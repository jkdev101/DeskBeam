# DeskBeam — User Guide

DeskBeam is a free, open-source remote desktop app inspired by AnyDesk. It lets you view and control your Windows, macOS, or Linux computer from your iPad — over your local network or the Internet.

---

## How It Works

```
Your iPad  ◄───── WebSocket ─────►  Relay Server  ◄───── WebSocket ─────►  Your PC/Mac
(Viewer)         (frames + input)    (cloud or LAN)      (screen capture)   (Host Agent)
```

1. The **Host Agent** runs on your computer and captures the screen
2. The **Relay Server** pairs devices using 9-digit Desk IDs
3. The **iPad app** (or web PWA) connects to the server, receives screen frames, and sends input back

---

## Quick Start (5 minutes)

### Step 1: Start the Relay Server

On any machine with Node.js 18+:

```bash
cd server
npm install
npm start
```

You'll see: `DeskBeam signaling & relay server listening on http://0.0.0.0:8787`

> **Note:** For Internet access, deploy the server to a cloud provider (see [DEPLOYMENT.md](DEPLOYMENT.md)).

### Step 2: Run the Host Agent on Your PC/Mac

On the computer you want to control (Python 3.10+ required):

```bash
cd host-agent
pip install -r requirements.txt
python deskbeam_host.py --server ws://<server-ip>:8787
```

You'll see your 9-digit Desk ID:

```
=== DeskBeam Host Ready ===
Your Desk ID : 482 910 374
Device Name  : MY-WORKSTATION
Relay Server : ws://192.168.1.100:8787
Waiting for incoming connections…
```

### Step 3: Connect from Your iPad

**Option A — Web PWA (no install needed):**
1. Open Safari on your iPad and go to `http://<server-ip>:8787`
2. Enter the 9-digit Desk ID and tap **Connect**
3. *(Optional)* Tap the Share button → **Add to Home Screen** for a fullscreen app experience

**Option B — Native iPadOS app:**
1. Install the DeskBeam app (see [DEPLOYMENT.md](DEPLOYMENT.md) for .ipa installation)
2. Open the app → tap the ⚙️ gear icon → set your relay server URL
3. Enter the Desk ID and tap **Connect**

---

## Features

### Remote Desktop Control

| Feature | Description |
|---------|-------------|
| **Direct Touch** | Tap on the screen and your cursor appears exactly where you touch |
| **Trackpad Mode** | Slide your finger to move a virtual cursor (like a laptop trackpad) |
| **Two-Finger Tap** | Right-click |
| **Two-Finger Scroll** | Scroll up/down/left/right |
| **Pinch to Zoom** | Zoom into the remote screen for detail work |
| **Apple Pencil** | Precise cursor positioning (native app) |
| **Magic Keyboard** | Full hardware keyboard support with modifier keys |

### Virtual Special Keys Bar

A toolbar at the bottom provides keys not available on the iPad keyboard:

| Button | Action |
|--------|--------|
| Esc | Escape key |
| Tab | Tab key |
| Ctrl / Alt / Cmd/Win | Toggle modifier (stays active for next keypress) |
| Bksp | Backspace |
| Enter | Enter/Return |
| ← ↑ ↓ → | Arrow keys |
| Ctrl+Alt+Del | Send Ctrl+Alt+Delete combo (Windows lock screen, Task Manager) |

### Quality Profiles

Switch between three streaming modes:

| Profile | Resolution Scale | JPEG Quality | Best For |
|---------|-----------------|--------------|----------|
| **Speed** | 55% | 45% | Slow connections, basic tasks |
| **Balanced** | 75% | 65% | General use (default) |
| **HD** | 100% | 82% | Detail work, reading text |

### Clipboard Sync

- Tap the **Clipboard** button to send your iPad's clipboard to the remote PC
- The host automatically pushes its clipboard to your iPad when it changes

### iPad Screen Sharing (Broadcast)

Share your iPad's screen so others can view it:

1. On the **Home screen**, find the **Share This iPad Screen** card
2. Tap the **broadcast button** (the radio wave icon)
3. iOS will show the ReplayKit broadcast picker — select **DeskBeam Screen Share**
4. Share the displayed Desk ID with the viewer

> **Note:** iPad screen sharing is **view-only**. Apple does not allow third-party apps to inject touch events into the system.

### Unattended Access

For accessing your PC without someone at the keyboard:

```bash
python deskbeam_host.py --server ws://your-server:8787 --password "my-secret-password"
```

Then on the iPad, enter the password in the **Unattended password** field before connecting. The connection is accepted automatically without a consent prompt.

---

## Security

| Feature | Detail |
|---------|--------|
| **Interactive Consent** | By default, every incoming connection shows a prompt on the host PC — you must click Accept |
| **Password Hashing** | Unattended passwords are hashed with scrypt (salt + 32-byte key) on the server — plaintext is never stored |
| **Timing-Safe Comparison** | Password verification uses `crypto.timingSafeEqual` to prevent timing attacks |
| **Session Isolation** | Each session has a unique UUID; frames and input are only relayed between matched peers |
| **TLS Support** | Deploy behind a TLS reverse proxy for encrypted `wss://` connections over the Internet |

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| "Relay Offline" / Can't connect | Check that the relay server is running and the URL is correct. Ensure your iPad and server are on the same network (or use a public deployment). |
| "Peer Offline" when entering Desk ID | The host agent isn't connected to the relay server. Check the host agent terminal for errors. |
| Black screen after connecting | The host agent may have crashed. Restart it. Check monitor index (`--monitor 1`). |
| Lag / low FPS | Switch to **Speed** quality profile. Ensure you're on a good Wi-Fi network. Use LAN when possible. |
| Keyboard not working | Tap the **Keyboard** button in the session toolbar to show the on-screen keyboard. For Magic Keyboard, just type — it's forwarded automatically. |
| App expires after 7 days | Re-sideload the .ipa with Sideloadly, or use AltStore's auto-refresh feature (see [DEPLOYMENT.md](DEPLOYMENT.md)). |
| iPad broadcast shows no Desk ID | Ensure the relay server URL is set correctly in Relay Settings (⚙️). The broadcast extension connects independently. |
