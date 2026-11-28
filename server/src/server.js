import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/**
 * Generates a 9-digit AnyDesk-style numeric Desk ID (e.g., "482910374").
 */
export function generateDeskId(existingIds = new Set(), _isMap = false) {
  for (let i = 0; i < 100; i++) {
    const num = crypto.randomInt(100_000_000, 999_999_999);
    const id = String(num);
    if (!existingIds.has(id)) return id;
  }
  return String(Date.now()).slice(-9);
}

/**
 * Normalizes a Desk ID by stripping spaces and hyphens.
 */
export function normalizeDeskId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw).replace(/[\s-]+/g, '').trim();
}

/**
 * Verifies a plaintext password against a salt:hash string using timing-safe comparison.
 */
export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof password !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  const a = Buffer.from(derived, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Creates the DeskBeam HTTP + WebSocket signaling and relay server.
 */
export function createDeskBeamServer(options = {}) {
  const port = options.port ?? Number(process.env.PORT || 8787);
  const host = options.host ?? (process.env.HOST || '0.0.0.0');
  const publicDir = options.publicDir ?? PUBLIC_DIR;

  /** @type {Map<string, { deskId: string, ws: WebSocket, deviceName: string, platform: string, capabilities: object, passwordHash: string | null, trustedCredentials: Map<string, string>, registeredAt: number }>} */
  const peers = new Map();

  /** @type {Map<string, Map<string, string>>} */
  const trustedCredentialsByDeskId = new Map();

  /** @type {Map<string, { sessionId: string, callerId: string, targetId: string, status: 'pending' | 'active', permissions: object, pendingCredential?: { username: string, passwordHash: string } | null, createdAt: number }>} */
  const sessions = new Map();

  const httpServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        peersOnline: peers.size,
        activeSessions: Array.from(sessions.values()).filter((s) => s.status === 'active').length,
      }));
      return;
    }

    if (reqUrl.pathname === '/api/ice-config') {
      const stunUrls = (process.env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').filter(Boolean);
      const iceServers = [{ urls: stunUrls }];
      if (process.env.TURN_URL) {
        iceServers.push({
          urls: process.env.TURN_URL,
          username: process.env.TURN_USERNAME || '',
          credential: process.env.TURN_PASSWORD || '',
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ iceServers }));
      return;
    }

    // Serve static PWA / Web Viewer files
    let relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const resolvedPublic = path.resolve(publicDir);
    let filePath = path.resolve(publicDir, safePath);

    if (!filePath.startsWith(resolvedPublic + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(resolvedPublic, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  const wss = new WebSocketServer({ server: httpServer, maxPayload: 16 * 1024 * 1024 });

  function cleanupPeer(ws) {
    const deskId = ws._deskId;
    if (!deskId) return;
    const peer = peers.get(deskId);
    if (peer && peer.ws === ws) {
      peers.delete(deskId);
    }

    for (const [sessionId, session] of sessions.entries()) {
      if (session.callerId === deskId || session.targetId === deskId) {
        const otherId = session.callerId === deskId ? session.targetId : session.callerId;
        const otherPeer = peers.get(otherId);
        if (otherPeer) {
          sendJson(otherPeer.ws, {
            type: 'session-ended',
            sessionId,
            reason: 'peer_disconnected',
            endedBy: deskId,
          });
        }
        sessions.delete(sessionId);
      }
    }
  }

  function handleRegister(ws, msg) {
    const requestedId = normalizeDeskId(msg.deskId);
    let deskId = /^\d{9}$/.test(requestedId) ? requestedId : generateDeskId(new Set(peers.keys()));

    // If a stale socket holds the same ID and isn't open, replace it; otherwise issue a new ID if requested wasn't owned
    const existing = peers.get(deskId);
    if (existing && existing.ws !== ws) {
      if (existing.ws.readyState === WebSocket.OPEN && (!msg.deviceSecret || msg.deviceSecret !== existing.deviceSecret)) {
        deskId = generateDeskId(new Set(peers.keys()));
      } else {
        try { existing.ws.close(4000, 'Replaced by newer connection'); } catch {}
      }
    }

    const passwordHash = typeof msg.unattendedPassword === 'string' && msg.unattendedPassword.length > 0
      ? hashPassword(msg.unattendedPassword)
      : (typeof msg.passwordHash === 'string' ? msg.passwordHash : null);

    let trustedCredentials = trustedCredentialsByDeskId.get(deskId);
    if (!trustedCredentials) {
      trustedCredentials = new Map();
      trustedCredentialsByDeskId.set(deskId, trustedCredentials);
    }
    if (msg.trustedUsers && typeof msg.trustedUsers === 'object') {
      trustedCredentials.clear();
      for (const [uname, phash] of Object.entries(msg.trustedUsers)) {
        const cleanUname = String(uname).trim().toLowerCase();
        if (cleanUname && typeof phash === 'string' && phash.includes(':')) {
          trustedCredentials.set(cleanUname, phash);
        }
      }
    }

    ws._deskId = deskId;
    peers.set(deskId, {
      deskId,
      ws,
      deviceName: String(msg.deviceName || 'Unnamed Device').slice(0, 64),
      platform: String(msg.platform || 'unknown').slice(0, 32),
      capabilities: typeof msg.capabilities === 'object' && msg.capabilities ? msg.capabilities : {
        viewScreen: true,
        remoteControl: true,
        clipboard: true,
      },
      deviceSecret: typeof msg.deviceSecret === 'string' ? msg.deviceSecret : null,
      passwordHash,
      trustedCredentials,
      registeredAt: Date.now(),
    });

    sendJson(ws, {
      type: 'registered',
      deskId,
      serverTime: Date.now(),
    });
  }

  function handleConnectRequest(ws, msg) {
    const callerId = ws._deskId;
    if (!callerId) {
      sendJson(ws, { type: 'error', code: 'NOT_REGISTERED', message: 'Register before connecting.' });
      return;
    }

    const targetId = normalizeDeskId(msg.targetId);
    if (!targetId || targetId === callerId) {
      sendJson(ws, { type: 'connect-rejected', targetId, reason: 'invalid_target_id' });
      return;
    }

    const targetPeer = peers.get(targetId);
    if (!targetPeer || targetPeer.ws.readyState !== WebSocket.OPEN) {
      sendJson(ws, { type: 'connect-rejected', targetId, reason: 'peer_offline' });
      return;
    }

    const callerPeer = peers.get(callerId);
    const sessionId = crypto.randomUUID();
    const username = typeof msg.username === 'string' ? msg.username.trim().toLowerCase() : '';
    const password = typeof msg.password === 'string' ? msg.password : '';

    const requestedPermissions = {
      viewScreen: true,
      remoteControl: msg.permissions?.remoteControl !== false && targetPeer.capabilities?.remoteControl !== false,
      clipboard: msg.permissions?.clipboard !== false,
    };

    // 1. If both username and password are provided, check Trust-On-First-Use (TOFU) credentials
    let pendingCredential = null;
    if (username && password) {
      const storedUserHash = targetPeer.trustedCredentials.get(username);
      if (storedUserHash) {
        if (!verifyPassword(password, storedUserHash)) {
          sendJson(ws, { type: 'connect-rejected', targetId, reason: 'invalid_credentials' });
          return;
        }
        sessions.set(sessionId, {
          sessionId,
          callerId,
          targetId,
          status: 'active',
          permissions: requestedPermissions,
          createdAt: Date.now(),
        });
        sendJson(ws, {
          type: 'session-accepted',
          sessionId,
          targetId,
          targetName: targetPeer.deviceName,
          targetPlatform: targetPeer.platform,
          capabilities: targetPeer.capabilities,
          permissions: requestedPermissions,
          authMethod: 'trusted_user',
        });
        sendJson(targetPeer.ws, {
          type: 'session-started',
          sessionId,
          callerId,
          callerName: callerPeer?.deviceName || callerId,
          callerPlatform: callerPeer?.platform || 'unknown',
          username,
          permissions: requestedPermissions,
          authMethod: 'trusted_user',
        });
        return;
      }
      // First time with this username+password: require interactive approval, then remember on accept
      pendingCredential = { username, passwordHash: hashPassword(password) };
    }

    const passwordMatches = !username && targetPeer.passwordHash && password
      ? verifyPassword(password, targetPeer.passwordHash)
      : false;

    if (passwordMatches) {
      sessions.set(sessionId, {
        sessionId,
        callerId,
        targetId,
        status: 'active',
        permissions: requestedPermissions,
        createdAt: Date.now(),
      });

      sendJson(ws, {
        type: 'session-accepted',
        sessionId,
        targetId,
        targetName: targetPeer.deviceName,
        targetPlatform: targetPeer.platform,
        capabilities: targetPeer.capabilities,
        permissions: requestedPermissions,
        authMethod: 'unattended_password',
      });

      sendJson(targetPeer.ws, {
        type: 'session-started',
        sessionId,
        callerId,
        callerName: callerPeer?.deviceName || callerId,
        callerPlatform: callerPeer?.platform || 'unknown',
        permissions: requestedPermissions,
        authMethod: 'unattended_password',
      });
      return;
    }

    sessions.set(sessionId, {
      sessionId,
      callerId,
      targetId,
      status: 'pending',
      permissions: requestedPermissions,
      pendingCredential,
      createdAt: Date.now(),
    });

    sendJson(ws, {
      type: 'connect-pending',
      sessionId,
      targetId,
      targetName: targetPeer.deviceName,
      targetPlatform: targetPeer.platform,
    });

    sendJson(targetPeer.ws, {
      type: 'incoming-session',
      sessionId,
      callerId,
      callerName: callerPeer?.deviceName || callerId,
      callerPlatform: callerPeer?.platform || 'unknown',
      username: username || undefined,
      permissions: requestedPermissions,
    });
  }

  function handleSessionResponse(ws, msg) {
    const responderId = ws._deskId;
    const session = sessions.get(msg.sessionId);
    if (!session || session.targetId !== responderId || session.status !== 'pending') {
      sendJson(ws, { type: 'error', code: 'SESSION_NOT_FOUND', message: 'Pending session not found.' });
      return;
    }

    const callerPeer = peers.get(session.callerId);
    const targetPeer = peers.get(session.targetId);

    if (!msg.accepted) {
      sessions.delete(session.sessionId);
      if (callerPeer) {
        sendJson(callerPeer.ws, {
          type: 'connect-rejected',
          sessionId: session.sessionId,
          targetId: session.targetId,
          reason: msg.reason || 'rejected_by_user',
        });
      }
      return;
    }

    session.status = 'active';
    if (msg.permissions && typeof msg.permissions === 'object') {
      session.permissions = {
        viewScreen: true,
        remoteControl: Boolean(msg.permissions.remoteControl) && targetPeer?.capabilities?.remoteControl !== false,
        clipboard: Boolean(msg.permissions.clipboard),
      };
    }

    let trustedUser = null;
    if (session.pendingCredential && targetPeer) {
      targetPeer.trustedCredentials.set(session.pendingCredential.username, session.pendingCredential.passwordHash);
      trustedUser = session.pendingCredential;
      session.pendingCredential = null;
    }

    if (callerPeer) {
      sendJson(callerPeer.ws, {
        type: 'session-accepted',
        sessionId: session.sessionId,
        targetId: session.targetId,
        targetName: targetPeer?.deviceName || session.targetId,
        targetPlatform: targetPeer?.platform || 'unknown',
        capabilities: targetPeer?.capabilities || {},
        permissions: session.permissions,
        authMethod: 'interactive',
      });
    }

    sendJson(ws, {
      type: 'session-started',
      sessionId: session.sessionId,
      callerId: session.callerId,
      callerName: callerPeer?.deviceName || session.callerId,
      callerPlatform: callerPeer?.platform || 'unknown',
      permissions: session.permissions,
      trustedUser,
      authMethod: 'interactive',
    });
  }

  function forwardToPeer(ws, msg) {
    const senderId = ws._deskId;
    const session = sessions.get(msg.sessionId);
    if (!session || session.status !== 'active') return;
    if (session.callerId !== senderId && session.targetId !== senderId) return;

    // Enforce remoteControl permission on input events
    if (msg.type === 'input' && !session.permissions.remoteControl) {
      sendJson(ws, { type: 'error', code: 'PERMISSION_DENIED', message: 'Remote control is disabled for this session.' });
      return;
    }

    const recipientId = session.callerId === senderId ? session.targetId : session.callerId;
    const recipient = peers.get(recipientId);
    if (!recipient || recipient.ws.readyState !== WebSocket.OPEN) return;

    sendJson(recipient.ws, { ...msg, fromId: senderId });
  }

  function handleEndSession(ws, msg) {
    const senderId = ws._deskId;
    const session = sessions.get(msg.sessionId);
    if (!session) return;
    if (session.callerId !== senderId && session.targetId !== senderId) return;

    const otherId = session.callerId === senderId ? session.targetId : session.callerId;
    const otherPeer = peers.get(otherId);
    if (otherPeer) {
      sendJson(otherPeer.ws, {
        type: 'session-ended',
        sessionId: session.sessionId,
        reason: msg.reason || 'ended_by_peer',
        endedBy: senderId,
      });
    }
    sessions.delete(session.sessionId);
  }

  /**
   * Binary relay packet format:
   * [1 byte version=1][36 bytes ASCII sessionId UUID][payload bytes (e.g. JPEG frame)]
   */
  function handleBinaryRelay(ws, buffer) {
    const senderId = ws._deskId;
    if (!senderId || buffer.length < 38 || buffer[0] !== 1) return;
    const sessionId = buffer.subarray(1, 37).toString('ascii');
    const session = sessions.get(sessionId);
    if (!session || session.status !== 'active') return;
    if (session.callerId !== senderId && session.targetId !== senderId) return;

    const recipientId = session.callerId === senderId ? session.targetId : session.callerId;
    const recipient = peers.get(recipientId);
    if (recipient && recipient.ws.readyState === WebSocket.OPEN) {
      recipient.ws.send(buffer, { binary: true });
    }
  }

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        handleBinaryRelay(ws, Buffer.isBuffer(data) ? data : Buffer.from(data));
        return;
      }

      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_JSON', message: 'Malformed JSON payload.' });
        return;
      }

      switch (msg.type) {
        case 'register':
          handleRegister(ws, msg);
          break;
        case 'lookup': {
          const targetId = normalizeDeskId(msg.targetId);
          const peer = peers.get(targetId);
          sendJson(ws, {
            type: 'lookup-result',
            targetId,
            online: Boolean(peer && peer.ws.readyState === WebSocket.OPEN),
            deviceName: peer?.deviceName || null,
            platform: peer?.platform || null,
            capabilities: peer?.capabilities || null,
          });
          break;
        }
        case 'connect-request':
          handleConnectRequest(ws, msg);
          break;
        case 'session-response':
          handleSessionResponse(ws, msg);
          break;
        case 'end-session':
          handleEndSession(ws, msg);
          break;
        case 'rtc-offer':
        case 'rtc-answer':
        case 'rtc-ice':
        case 'frame':
        case 'input':
        case 'clipboard':
        case 'laser-pointer':
        case 'quality':
        case 'ping-session':
          forwardToPeer(ws, msg);
          break;
        case 'heartbeat':
          sendJson(ws, { type: 'heartbeat-ack', serverTime: Date.now() });
          break;
        default:
          sendJson(ws, { type: 'error', code: 'UNKNOWN_TYPE', message: `Unsupported message type: ${msg.type}` });
      }
    });

    ws.on('close', () => cleanupPeer(ws));
    ws.on('error', () => cleanupPeer(ws));
  });

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  heartbeatTimer.unref();

  return {
    httpServer,
    wss,
    peers,
    sessions,
    async listen() {
      await new Promise((resolve) => httpServer.listen(port, host, resolve));
      const addr = httpServer.address();
      return { host, port: typeof addr === 'object' && addr ? addr.port : port };
    },
    async close() {
      clearInterval(heartbeatTimer);
      for (const client of wss.clients) {
        try { client.close(); } catch {}
      }
      await new Promise((resolve) => wss.close(() => httpServer.close(resolve)));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = createDeskBeamServer();
  srv.listen().then(({ host, port }) => {
    console.log(`DeskBeam signaling & relay server listening on http://${host}:${port}`);
  });
}
