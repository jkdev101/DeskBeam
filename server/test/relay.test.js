import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createDeskBeamServer, generateDeskId, normalizeDeskId, hashPassword, verifyPassword } from '../src/server.js';

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];

    ws.on('message', (data, isBinary) => {
      const msg = isBinary ? { _binary: Buffer.from(data) } : JSON.parse(data.toString('utf8'));
      if (waiters.length > 0) {
        waiters.shift()(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.nextMessage = (timeoutMs = 3000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((m) => {
          clearTimeout(timer);
          res(m);
        });
      });
    };

    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

test('Desk ID generation & password hashing helpers', () => {
  const id = generateDeskId();
  assert.match(id, /^\d{9}$/);
  assert.equal(normalizeDeskId('482 910-374'), '482910374');

  const hashed = hashPassword('secret-123');
  assert.equal(verifyPassword('secret-123', hashed), true);
  assert.equal(verifyPassword('wrong', hashed), false);
});

test('Interactive pairing, input relay, binary frame relay, and disconnect cleanup', async () => {
  const srv = createDeskBeamServer({ port: 0, host: '127.0.0.1' });
  const { port } = await srv.listen();
  const url = `ws://127.0.0.1:${port}`;

  const hostWs = await connectWs(url);
  const ipadWs = await connectWs(url);

  try {
    hostWs.send(JSON.stringify({
      type: 'register',
      deskId: '111222333',
      deviceName: 'Workstation PC',
      platform: 'windows',
      capabilities: { viewScreen: true, remoteControl: true, clipboard: true },
    }));
    const hostReg = await hostWs.nextMessage();
    assert.equal(hostReg.type, 'registered');
    assert.equal(hostReg.deskId, '111222333');

    ipadWs.send(JSON.stringify({
      type: 'register',
      deskId: '444555666',
      deviceName: 'iPad Pro',
      platform: 'ipados',
      capabilities: { viewScreen: true, remoteControl: false, clipboard: true },
    }));
    const ipadReg = await ipadWs.nextMessage();
    assert.equal(ipadReg.type, 'registered');
    assert.equal(ipadReg.deskId, '444555666');

    // iPad requests session to Workstation PC
    ipadWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '111 222 333',
      permissions: { remoteControl: true, clipboard: true },
    }));

    const pending = await ipadWs.nextMessage();
    assert.equal(pending.type, 'connect-pending');
    const incoming = await hostWs.nextMessage();
    assert.equal(incoming.type, 'incoming-session');
    assert.equal(incoming.callerId, '444555666');

    // Host accepts
    hostWs.send(JSON.stringify({
      type: 'session-response',
      sessionId: incoming.sessionId,
      accepted: true,
      permissions: { remoteControl: true, clipboard: true },
    }));

    const accepted = await ipadWs.nextMessage();
    assert.equal(accepted.type, 'session-accepted');
    const started = await hostWs.nextMessage();
    assert.equal(started.type, 'session-started');

    // iPad sends mouse click input
    ipadWs.send(JSON.stringify({
      type: 'input',
      sessionId: accepted.sessionId,
      event: { kind: 'mouse_click', x: 0.5, y: 0.5, button: 'left' },
    }));
    const relayedInput = await hostWs.nextMessage();
    assert.equal(relayedInput.type, 'input');
    assert.equal(relayedInput.event.kind, 'mouse_click');

    // Host sends binary JPEG frame
    const header = Buffer.alloc(37);
    header[0] = 1;
    header.write(accepted.sessionId, 1, 36, 'ascii');
    const payload = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    hostWs.send(Buffer.concat([header, payload]));

    const relayedFrame = await ipadWs.nextMessage();
    assert.ok(relayedFrame._binary);
    assert.equal(relayedFrame._binary.subarray(37).equals(payload), true);

    // Host disconnects -> iPad notified
    hostWs.close();
    const ended = await ipadWs.nextMessage();
    assert.equal(ended.type, 'session-ended');
    assert.equal(ended.reason, 'peer_disconnected');
  } finally {
    hostWs.close();
    ipadWs.close();
    await srv.close();
  }
});

test('Unattended password authentication and view-only enforcement for iPad screen share', async () => {
  const srv = createDeskBeamServer({ port: 0, host: '127.0.0.1' });
  const { port } = await srv.listen();
  const url = `ws://127.0.0.1:${port}`;

  const ipadShareWs = await connectWs(url);
  const viewerWs = await connectWs(url);

  try {
    ipadShareWs.send(JSON.stringify({
      type: 'register',
      deskId: '777888999',
      deviceName: 'iPad Air Broadcast',
      platform: 'ipados',
      unattendedPassword: 'ipad-view-pass',
      capabilities: { viewScreen: true, remoteControl: false, clipboard: true },
    }));
    await ipadShareWs.nextMessage();

    viewerWs.send(JSON.stringify({
      type: 'register',
      deviceName: 'Windows Viewer',
      platform: 'windows',
    }));
    await viewerWs.nextMessage();

    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '777888999',
      password: 'ipad-view-pass',
      permissions: { remoteControl: true },
    }));

    const accepted = await viewerWs.nextMessage();
    assert.equal(accepted.type, 'session-accepted');
    assert.equal(accepted.authMethod, 'unattended_password');
    // Server must clamp remoteControl to false because iPadOS does not allow remote input injection
    assert.equal(accepted.permissions.remoteControl, false);

    await ipadShareWs.nextMessage(); // session-started

    viewerWs.send(JSON.stringify({
      type: 'input',
      sessionId: accepted.sessionId,
      event: { kind: 'mouse_click', x: 0.2, y: 0.2, button: 'left' },
    }));
    const denied = await viewerWs.nextMessage();
    assert.equal(denied.type, 'error');
    assert.equal(denied.code, 'PERMISSION_DENIED');
  } finally {
    ipadShareWs.close();
    viewerWs.close();
    await srv.close();
  }
});

test('Username+password asks approval on first connect, then connects seamlessly on matching credentials', async () => {
  const srv = createDeskBeamServer({ port: 0, host: '127.0.0.1' });
  const { port } = await srv.listen();
  const url = `ws://127.0.0.1:${port}`;

  const hostWs = await connectWs(url);
  const viewerWs = await connectWs(url);

  try {
    hostWs.send(JSON.stringify({
      type: 'register',
      deskId: '999888777',
      deviceName: 'Office PC',
      platform: 'windows',
    }));
    await hostWs.nextMessage();

    viewerWs.send(JSON.stringify({
      type: 'register',
      deviceName: 'iPad Safari',
      platform: 'web',
    }));
    await viewerWs.nextMessage();

    // 1st connection with username + password -> must ask approval
    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '999888777',
      username: 'Alice',
      password: 'my-user-pass',
      permissions: { remoteControl: true, clipboard: true },
    }));

    const pending = await viewerWs.nextMessage();
    assert.equal(pending.type, 'connect-pending');

    const incoming = await hostWs.nextMessage();
    assert.equal(incoming.type, 'incoming-session');
    assert.equal(incoming.username, 'alice');

    hostWs.send(JSON.stringify({
      type: 'session-response',
      sessionId: incoming.sessionId,
      accepted: true,
      permissions: { remoteControl: true, clipboard: true },
    }));

    const firstAccepted = await viewerWs.nextMessage();
    assert.equal(firstAccepted.type, 'session-accepted');
    assert.equal(firstAccepted.authMethod, 'interactive');

    const firstStarted = await hostWs.nextMessage();
    assert.equal(firstStarted.type, 'session-started');
    assert.equal(firstStarted.trustedUser.username, 'alice');

    // End 1st session
    viewerWs.send(JSON.stringify({ type: 'end-session', sessionId: firstAccepted.sessionId }));
    await hostWs.nextMessage(); // session-ended

    // 2nd connection with same username + password -> seamless without approval
    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '999888777',
      username: 'alice',
      password: 'my-user-pass',
      permissions: { remoteControl: true, clipboard: true },
    }));

    const secondAccepted = await viewerWs.nextMessage();
    assert.equal(secondAccepted.type, 'session-accepted');
    assert.equal(secondAccepted.authMethod, 'trusted_user');

    const secondStarted = await hostWs.nextMessage();
    assert.equal(secondStarted.type, 'session-started');
    assert.equal(secondStarted.authMethod, 'trusted_user');

    // Wrong password for trusted username -> rejected
    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '999888777',
      username: 'alice',
      password: 'wrong-password',
    }));
    const rejected = await viewerWs.nextMessage();
    assert.equal(rejected.type, 'connect-rejected');
    assert.equal(rejected.reason, 'invalid_credentials');
  } finally {
    hostWs.close();
    viewerWs.close();
    await srv.close();
  }
});
