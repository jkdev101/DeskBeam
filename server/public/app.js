(() => {
  const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  const RECENT_KEY = 'deskbeam_recent_peers_v1';
  const DEVICE_ID_KEY = 'deskbeam_my_id_v1';

  const els = {
    homeView: document.getElementById('home-view'),
    sessionView: document.getElementById('session-view'),
    connectionPill: document.getElementById('connection-pill'),
    myDeskId: document.getElementById('my-desk-id'),
    copyIdBtn: document.getElementById('copy-id-btn'),
    connectForm: document.getElementById('connect-form'),
    targetIdInput: document.getElementById('target-id-input'),
    usernameInput: document.getElementById('username-input'),
    passwordInput: document.getElementById('password-input'),
    statusBanner: document.getElementById('status-banner'),
    recentList: document.getElementById('recent-list'),
    clearRecentBtn: document.getElementById('clear-recent-btn'),
    remoteTitle: document.getElementById('remote-title'),
    sessionModeBadge: document.getElementById('session-mode-badge'),
    fpsCounter: document.getElementById('fps-counter'),
    inputModeBtn: document.getElementById('input-mode-btn'),
    qualityBtn: document.getElementById('quality-btn'),
    keyboardToggleBtn: document.getElementById('keyboard-toggle-btn'),
    clipboardBtn: document.getElementById('clipboard-btn'),
    disconnectBtn: document.getElementById('disconnect-btn'),
    canvasStage: document.getElementById('canvas-stage'),
    canvas: document.getElementById('remote-canvas'),
    remoteCursor: document.getElementById('remote-cursor'),
    laserDot: document.getElementById('laser-dot'),
    hiddenKeyboardInput: document.getElementById('hidden-keyboard-input'),
    incomingModal: document.getElementById('incoming-modal'),
    incomingSummary: document.getElementById('incoming-summary'),
    acceptBtn: document.getElementById('accept-btn'),
    rejectBtn: document.getElementById('reject-btn'),
  };

  const ctx = els.canvas.getContext('2d');
  let ws = null;
  let myDeskId = localStorage.getItem(DEVICE_ID_KEY) || '';
  let activeSession = null;
  let pendingIncoming = null;
  let touchMode = 'direct'; // 'direct' | 'trackpad'
  let qualityProfile = 'hd'; // 'speed' | 'balanced' | 'hd'
  let keyboardOpen = false;
  let cursorPos = { x: 0.5, y: 0.5 };
  let activeMods = { ctrl: false, alt: false, meta: false };
  let frameCount = 0;
  let lastFpsTick = performance.now();

  function formatDeskId(id) {
    const clean = String(id || '').replace(/\D/g, '');
    return clean.length === 9 ? `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6)}` : clean || '--- --- ---';
  }

  function showStatus(text) {
    els.statusBanner.textContent = text;
    els.statusBanner.classList.remove('hidden');
  }

  function hideStatus() {
    els.statusBanner.classList.add('hidden');
  }

  function saveRecent(peer) {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter((p) => p.deskId !== peer.deskId);
    list.unshift({ ...peer, lastConnected: Date.now() });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 12)));
    renderRecent();
  }

  function renderRecent() {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (list.length === 0) {
      els.recentList.innerHTML = '<p class="muted">No recent sessions yet. Enter a 9-digit Desk ID above to connect.</p>';
      return;
    }
    els.recentList.innerHTML = '';
    for (const item of list) {
      const card = document.createElement('div');
      card.className = 'recent-card';
      card.innerHTML = `
        <strong>${escapeHtml(item.deviceName || 'Remote Desk')}</strong>
        <span class="muted">${formatDeskId(item.deskId)} · ${escapeHtml(item.platform || 'unknown')}</span>
      `;
      card.addEventListener('click', () => {
        els.targetIdInput.value = formatDeskId(item.deskId);
        els.targetIdInput.focus();
      });
      els.recentList.appendChild(card);
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function connectSignaling() {
    ws = new WebSocket(WS_URL);
    ws.binaryType = 'arraybuffer';
    let heartbeatTimer = null;

    ws.addEventListener('open', () => {
      els.connectionPill.textContent = 'Relay Online';
      els.connectionPill.className = 'pill pill-online';
      ws.send(JSON.stringify({
        type: 'register',
        deskId: myDeskId,
        deviceName: /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? 'iPad Safari' : 'Web Browser',
        platform: 'web',
        capabilities: { viewScreen: false, remoteControl: false, clipboard: true },
      }));
      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'heartbeat' }));
        }
      }, 20000);
    });

    ws.addEventListener('message', (event) => {
      if (event.data instanceof ArrayBuffer) {
        handleBinaryFrame(event.data);
        return;
      }
      const msg = JSON.parse(event.data);
      handleMessage(msg);
    });

    ws.addEventListener('close', () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (activeSession) {
        leaveSession('Connection lost. Reconnecting…');
      }
      els.connectionPill.textContent = 'Reconnecting…';
      els.connectionPill.className = 'pill pill-offline';
      setTimeout(connectSignaling, 2000);
    });
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'registered':
        myDeskId = msg.deskId;
        localStorage.setItem(DEVICE_ID_KEY, myDeskId);
        els.myDeskId.textContent = formatDeskId(myDeskId);
        break;
      case 'connect-pending':
        showStatus(`Waiting for ${msg.targetName} (${formatDeskId(msg.targetId)}) to accept…`);
        break;
      case 'connect-rejected':
        showStatus(`Connection rejected: ${msg.reason || 'unavailable'}`);
        break;
      case 'session-accepted':
        hideStatus();
        enterSession(msg);
        break;
      case 'session-started':
        // We are the target — enter view-only session for the peer who connected to us
        hideStatus();
        enterSession({
          sessionId: msg.sessionId,
          targetId: msg.callerId,
          targetName: msg.callerName || msg.callerId,
          targetPlatform: msg.callerPlatform || 'unknown',
          permissions: msg.permissions,
        });
        break;
      case 'incoming-session':
        pendingIncoming = msg;
        els.incomingSummary.textContent = `${msg.callerName} (${formatDeskId(msg.callerId)}) wants to connect.`;
        els.incomingModal.classList.remove('hidden');
        break;
      case 'session-ended':
        leaveSession(`Session ended (${msg.reason || 'closed'})`);
        break;
      case 'clipboard':
        if (msg.text && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(msg.text).catch(() => {});
        }
        break;
      case 'error':
        showStatus(msg.message || msg.code);
        break;
    }
  }

  function enterSession(msg) {
    activeSession = {
      sessionId: msg.sessionId,
      targetId: msg.targetId,
      targetName: msg.targetName,
      remoteControl: Boolean(msg.permissions?.remoteControl),
    };
    saveRecent({ deskId: msg.targetId, deviceName: msg.targetName, platform: msg.targetPlatform });
    els.remoteTitle.textContent = `${msg.targetName} (${formatDeskId(msg.targetId)})`;
    els.sessionModeBadge.textContent = activeSession.remoteControl ? 'Remote Control' : 'View Only (Laser Pointer)';
    els.homeView.classList.add('hidden');
    els.sessionView.classList.remove('hidden');
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'quality', sessionId: activeSession.sessionId, profile: qualityProfile }));
    }
  }

  function leaveSession(reasonText) {
    activeSession = null;
    pointerDown = false;
    lastPointer = null;
    keyboardOpen = false;
    els.hiddenKeyboardInput.blur();
    els.keyboardToggleBtn.classList.remove('active');
    activeMods = { ctrl: false, alt: false, meta: false };
    document.querySelectorAll('.special-keys-bar .mod-btn').forEach((b) => b.classList.remove('active'));
    frameCount = 0;
    els.fpsCounter.textContent = '0 fps';
    ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
    els.sessionView.classList.add('hidden');
    els.homeView.classList.remove('hidden');
    if (reasonText) showStatus(reasonText);
  }

  function handleBinaryFrame(buffer) {
    const view = new Uint8Array(buffer);
    if (view.length < 38 || view[0] !== 1) return;
    const jpegBlob = new Blob([view.subarray(37)], { type: 'image/jpeg' });
    createImageBitmap(jpegBlob).then((bitmap) => {
      if (els.canvas.width !== bitmap.width || els.canvas.height !== bitmap.height) {
        els.canvas.width = bitmap.width;
        els.canvas.height = bitmap.height;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      frameCount += 1;
      const now = performance.now();
      if (now - lastFpsTick >= 1000) {
        els.fpsCounter.textContent = `${frameCount} fps`;
        frameCount = 0;
        lastFpsTick = now;
      }
    }).catch(() => {});
  }

  function sendInput(eventPayload) {
    if (!activeSession || !ws || ws.readyState !== WebSocket.OPEN) return;
    if (!activeSession.remoteControl) {
      // On view-only iPad screen share, forward laser pointer coordinates instead
      if (typeof eventPayload.x === 'number' && typeof eventPayload.y === 'number') {
        ws.send(JSON.stringify({
          type: 'laser-pointer',
          sessionId: activeSession.sessionId,
          x: eventPayload.x,
          y: eventPayload.y,
        }));
      }
      return;
    }
    ws.send(JSON.stringify({
      type: 'input',
      sessionId: activeSession.sessionId,
      event: eventPayload,
    }));
  }

  function canvasNormalizedCoords(clientX, clientY) {
    const rect = els.canvas.getBoundingClientRect();
    const cw = els.canvas.width || rect.width || 1;
    const ch = els.canvas.height || rect.height || 1;
    const imgAspect = cw / ch;
    const boxAspect = (rect.width || 1) / (rect.height || 1);

    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (imgAspect > boxAspect) {
      drawH = rect.width / imgAspect;
      offsetY = (rect.height - drawH) / 2;
    } else {
      drawW = rect.height * imgAspect;
      offsetX = (rect.width - drawW) / 2;
    }

    const x = Math.min(1, Math.max(0, (clientX - rect.left - offsetX) / (drawW || 1)));
    const y = Math.min(1, Math.max(0, (clientY - rect.top - offsetY) / (drawH || 1)));
    return { x, y };
  }

  // Pointer & touch handling (Direct Touch + Trackpad Mode)
  let pointerDown = false;
  let lastPointer = null;
  let movedDistance = 0;

  els.canvas.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    movedDistance = 0;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (touchMode === 'direct') {
      cursorPos = canvasNormalizedCoords(e.clientX, e.clientY);
      sendInput({ kind: 'mouse_move', ...cursorPos });
    }
  });

  els.canvas.addEventListener('pointermove', (e) => {
    if (!activeSession) return;
    if (touchMode === 'direct') {
      cursorPos = canvasNormalizedCoords(e.clientX, e.clientY);
      sendInput({ kind: 'mouse_move', ...cursorPos });
    } else if (pointerDown && lastPointer) {
      const rect = els.canvas.getBoundingClientRect();
      const dx = (e.clientX - lastPointer.x) / (rect.width || 1);
      const dy = (e.clientY - lastPointer.y) / (rect.height || 1);
      movedDistance += Math.hypot(e.clientX - lastPointer.x, e.clientY - lastPointer.y);
      lastPointer = { x: e.clientX, y: e.clientY };
      cursorPos = {
        x: Math.min(1, Math.max(0, cursorPos.x + dx * 1.4)),
        y: Math.min(1, Math.max(0, cursorPos.y + dy * 1.4)),
      };
      sendInput({ kind: 'mouse_move', ...cursorPos });
    }
  });

  els.canvas.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    pointerDown = false;
    if (touchMode === 'direct' || movedDistance < 8) {
      const button = e.button === 2 ? 'right' : 'left';
      sendInput({ kind: 'mouse_click', ...cursorPos, button });
    }
  });

  els.canvas.addEventListener('pointercancel', () => {
    pointerDown = false;
    lastPointer = null;
  });

  els.canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    cursorPos = canvasNormalizedCoords(e.clientX, e.clientY);
    sendInput({ kind: 'mouse_click', ...cursorPos, button: 'right' });
  });

  els.canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    sendInput({ kind: 'mouse_scroll', dx: Math.round(-e.deltaX / 20), dy: Math.round(-e.deltaY / 20) });
  }, { passive: false });

  // Hardware & iPad on-screen virtual keyboard support
  const SPECIAL_KEYS = new Set([
    'Escape', 'Tab', 'Enter', 'Backspace', 'Delete',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Home', 'End', 'PageUp', 'PageDown',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  ]);

  window.addEventListener('keydown', (e) => {
    if (!activeSession) return;
    if (document.activeElement === els.targetIdInput || document.activeElement === els.usernameInput || document.activeElement === els.passwordInput) return;

    const inVirtualInput = document.activeElement === els.hiddenKeyboardInput;
    const hasModifier = e.ctrlKey || e.altKey || e.metaKey || activeMods.ctrl || activeMods.alt || activeMods.meta;

    // On iPad virtual keyboard, let normal/Unidentified keys flow through to beforeinput/input
    if (inVirtualInput && !SPECIAL_KEYS.has(e.key) && !hasModifier) {
      return;
    }

    if (e.key === 'Unidentified' || e.key === 'Process' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') {
      return;
    }

    e.preventDefault();
    sendInput({
      kind: 'key_press',
      key: e.key,
      mods: {
        ctrl: e.ctrlKey || activeMods.ctrl,
        alt: e.altKey || activeMods.alt,
        meta: e.metaKey || activeMods.meta,
        shift: e.shiftKey,
      },
    });
  });

  els.hiddenKeyboardInput.addEventListener('beforeinput', (e) => {
    if (!activeSession) return;
    if (e.inputType === 'deleteContentBackward') {
      e.preventDefault();
      sendInput({ kind: 'key_press', key: 'Backspace', mods: { ...activeMods } });
    } else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
      e.preventDefault();
      sendInput({ kind: 'key_press', key: 'Enter', mods: { ...activeMods } });
    }
  });

  els.hiddenKeyboardInput.addEventListener('input', (e) => {
    const val = e.target.value;
    if (val) {
      const hasMod = activeMods.ctrl || activeMods.alt || activeMods.meta;
      if (hasMod && val.length === 1) {
        sendInput({ kind: 'key_press', key: val, mods: { ...activeMods } });
      } else {
        sendInput({ kind: 'text', text: val });
      }
      e.target.value = '';
    }
  });

  document.querySelectorAll('.special-keys-bar .key-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mod = btn.dataset.mod;
      if (mod) {
        activeMods[mod] = !activeMods[mod];
        btn.classList.toggle('active', activeMods[mod]);
        return;
      }
      if (btn.dataset.combo === 'ctrl+alt+delete') {
        sendInput({ kind: 'key_combo', keys: ['ctrl', 'alt', 'delete'] });
        return;
      }
      if (btn.dataset.key) {
        sendInput({ kind: 'key_press', key: btn.dataset.key, mods: { ...activeMods } });
      }
    });
  });

  // UI buttons
  els.copyIdBtn.addEventListener('click', async () => {
    if (!myDeskId) return;
    await navigator.clipboard?.writeText(myDeskId).catch(() => {});
    els.copyIdBtn.textContent = 'Copied';
    setTimeout(() => { els.copyIdBtn.textContent = 'Copy'; }, 1200);
  });

  els.connectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const targetId = els.targetIdInput.value.replace(/\D/g, '');
    if (targetId.length !== 9) {
      showStatus('Please enter a valid 9-digit Desk ID.');
      return;
    }
    ws.send(JSON.stringify({
      type: 'connect-request',
      targetId,
      username: els.usernameInput.value.trim() || undefined,
      password: els.passwordInput.value || undefined,
      permissions: { remoteControl: true, clipboard: true },
    }));
  });

  els.clearRecentBtn.addEventListener('click', () => {
    localStorage.removeItem(RECENT_KEY);
    renderRecent();
  });

  els.inputModeBtn.addEventListener('click', () => {
    touchMode = touchMode === 'direct' ? 'trackpad' : 'direct';
    els.inputModeBtn.textContent = `Touch: ${touchMode === 'direct' ? 'Direct' : 'Trackpad'}`;
  });

  els.qualityBtn.addEventListener('click', () => {
    const order = ['speed', 'balanced', 'hd'];
    qualityProfile = order[(order.indexOf(qualityProfile) + 1) % order.length];
    els.qualityBtn.textContent = `Quality: ${qualityProfile[0].toUpperCase() + qualityProfile.slice(1)}`;
    if (activeSession && ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'quality', sessionId: activeSession.sessionId, profile: qualityProfile }));
    }
  });

  // Prevent button tap from blurring hiddenKeyboardInput before click runs
  els.keyboardToggleBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
  });
  els.keyboardToggleBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });

  els.keyboardToggleBtn.addEventListener('click', () => {
    if (keyboardOpen) {
      keyboardOpen = false;
      els.hiddenKeyboardInput.blur();
      els.keyboardToggleBtn.classList.remove('active');
    } else {
      keyboardOpen = true;
      els.hiddenKeyboardInput.focus({ preventScroll: true });
      els.keyboardToggleBtn.classList.add('active');
    }
  });

  els.hiddenKeyboardInput.addEventListener('focus', () => {
    keyboardOpen = true;
    els.keyboardToggleBtn.classList.add('active');
  });

  els.hiddenKeyboardInput.addEventListener('blur', () => {
    keyboardOpen = false;
    els.keyboardToggleBtn.classList.remove('active');
  });

  els.clipboardBtn.addEventListener('click', async () => {
    if (!activeSession || !navigator.clipboard?.readText) return;
    try {
      const text = await navigator.clipboard.readText();
      ws.send(JSON.stringify({ type: 'clipboard', sessionId: activeSession.sessionId, text }));
    } catch {}
  });

  els.disconnectBtn.addEventListener('click', () => {
    if (activeSession && ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'end-session', sessionId: activeSession.sessionId }));
    }
    leaveSession();
  });

  els.acceptBtn.addEventListener('click', () => {
    if (!pendingIncoming) return;
    ws.send(JSON.stringify({
      type: 'session-response',
      sessionId: pendingIncoming.sessionId,
      accepted: true,
      permissions: { remoteControl: false, clipboard: true },
    }));
    els.incomingModal.classList.add('hidden');
    pendingIncoming = null;
  });

  els.rejectBtn.addEventListener('click', () => {
    if (!pendingIncoming) return;
    ws.send(JSON.stringify({
      type: 'session-response',
      sessionId: pendingIncoming.sessionId,
      accepted: false,
    }));
    els.incomingModal.classList.add('hidden');
    pendingIncoming = null;
  });

  renderRecent();
  connectSignaling();
})();
