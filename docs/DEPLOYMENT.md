# DeskBeam — Deployment Guide

This document covers deploying every component of DeskBeam for production use: the relay server (cloud or self-hosted), the host agent (Windows/macOS/Linux), and the iPadOS app (.ipa build and installation).

---

## 1. Relay Server Deployment

The relay server is a lightweight Node.js WebSocket server (~500 lines, single dependency: `ws`). It needs to be accessible from both the host agent and the iPad client.

### Option A: Local Network (LAN only)

```bash
cd server
npm install
npm start
```

- Server runs on `http://0.0.0.0:8787`
- iPad and PC must be on the same Wi-Fi network
- Use `ws://<your-pc-ip>:8787` as the relay URL

### Option B: Docker

```bash
docker compose up -d --build
```

The `docker-compose.yml` exposes port `8787` and sets `STUN_URLS` for WebRTC.

### Option C: Railway (Free Tier)

[Railway](https://railway.app/) offers a free hobby plan.

1. Push the `server/` directory to a GitHub repository
2. Go to [railway.app](https://railway.app/) → **New Project** → **Deploy from GitHub repo**
3. Set the root directory to `server`
4. Add environment variables:
   ```
   PORT=8787
   STUN_URLS=stun:stun.l.google.com:19302
   ```
5. Railway provides a public `*.up.railway.app` URL with automatic TLS
6. Use `wss://your-app.up.railway.app` as the relay URL

### Option D: Render (Free Tier)

[Render](https://render.com/) offers a free web service tier.

1. Connect your GitHub repo
2. Create a **Web Service** → set root to `server/`
3. Build command: `npm install`
4. Start command: `node src/server.js`
5. Environment: `PORT=8787`
6. Use `wss://your-app.onrender.com` as the relay URL

> **Note:** Free tier services may sleep after inactivity. The host agent auto-reconnects when the server wakes up.

### Option E: Fly.io (Free Tier)

```bash
cd server
fly launch --name deskbeam-relay
fly deploy
```

Fly.io provides a free allowance with global edge deployment.

### Option F: VPS / Self-Hosted with TLS

For a dedicated server (DigitalOcean, Linode, Hetzner, etc.):

```bash
# Install Node.js 18+
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# Clone and start
git clone https://github.com/YOUR_USERNAME/DeskBeam.git
cd DeskBeam/server
npm install --omit=dev
PORT=8787 node src/server.js
```

**TLS with Caddy (recommended):**

```
# /etc/caddy/Caddyfile
relay.yourdomain.com {
    reverse_proxy localhost:8787
}
```

Caddy auto-provisions Let's Encrypt certificates. Clients connect via `wss://relay.yourdomain.com`.

**TLS with Nginx:**

```nginx
server {
    listen 443 ssl;
    server_name relay.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/relay.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }
}
```

### Process Management (systemd)

```ini
# /etc/systemd/system/deskbeam-relay.service
[Unit]
Description=DeskBeam Relay Server
After=network.target

[Service]
Type=simple
User=deskbeam
WorkingDirectory=/opt/deskbeam/server
ExecStart=/usr/bin/node src/server.js
Restart=always
Environment=PORT=8787
Environment=STUN_URLS=stun:stun.l.google.com:19302

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now deskbeam-relay
```

### Health Check

```bash
curl http://localhost:8787/health
# {"ok":true,"peersOnline":2,"activeSessions":1}
```

---

## 2. Host Agent Deployment

### Windows

```powershell
# Install Python 3.10+ from python.org
cd host-agent
pip install -r requirements.txt
python deskbeam_host.py --server wss://relay.yourdomain.com --name "Office PC"
```

**Run at startup (Task Scheduler):**

1. Open Task Scheduler → Create Task
2. Trigger: At logon
3. Action: Start a program
   - Program: `python`
   - Arguments: `C:\path\to\deskbeam_host.py --server wss://relay.yourdomain.com --password "secret" --auto-accept`
4. Conditions: Uncheck "Start only if on AC power"

### macOS

```bash
pip3 install -r requirements.txt
python3 deskbeam_host.py --server wss://relay.yourdomain.com
```

> **Note:** macOS requires Screen Recording permission. Grant it in **System Settings → Privacy & Security → Screen Recording** when prompted.

**Run as a Launch Agent:**

```xml
<!-- ~/Library/LaunchAgents/com.deskbeam.host.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.deskbeam.host</string>
    <key>ProgramArguments</key>
    <array>
        <string>/usr/local/bin/python3</string>
        <string>/opt/deskbeam/host-agent/deskbeam_host.py</string>
        <string>--server</string>
        <string>wss://relay.yourdomain.com</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/com.deskbeam.host.plist
```

### Linux

```bash
pip3 install -r requirements.txt
python3 deskbeam_host.py --server wss://relay.yourdomain.com
```

> **Note:** Requires a running X11 or Wayland session for screen capture.

---

## 3. iPadOS App — Build & Install

### Prerequisites

- **macOS** with **Xcode 15+** (iOS apps cannot be built on Windows/Linux)
- [XcodeGen](https://github.com/yonaskolb/XcodeGen): `brew install xcodegen`
- An **Apple ID** (free or paid Developer account)

### Build the .xcarchive / .ipa

```bash
cd ios-app
xcodegen generate
open DeskBeam.xcodeproj
```

In Xcode:
1. Select your Apple Developer Team for both targets:
   - `DeskBeam` (main app)
   - `DeskBeamBroadcastExtension` (screen share)
2. Keep the App Group `group.com.deskbeam.ipad` enabled on both targets
3. Select scheme **DeskBeam** → destination **Any iOS Device (arm64)**
4. **Product → Archive**
5. In the Organizer window: **Distribute App → Ad Hoc** (or **Development**) → **Export**
6. This produces the `.ipa` file

### Install on iPad

#### Method 1: Direct from Xcode (Easiest)

1. Connect your iPad via USB
2. Select your iPad as the run destination
3. Click **Run ▶** — the app installs and launches directly

#### Method 2: Sideloadly (Free — Windows & macOS)

Best for installing a pre-built `.ipa` without Xcode:

1. Download [Sideloadly](https://sideloadly.io/)
2. **Windows only:** Install the desktop versions of [iTunes](https://www.apple.com/itunes/) and [iCloud](https://support.apple.com/en-us/HT204283) from Apple's website (**not** the Microsoft Store versions)
3. Connect your iPad via USB and unlock it
4. Drag the `.ipa` into the Sideloadly window
5. Enter your Apple ID → click **Start** → enter your password
6. On iPad: **Settings → General → VPN & Device Management → [your Apple ID] → Trust**

#### Method 3: AltStore (Free — Wireless Refresh)

Best for long-term use since it auto-refreshes the 7-day expiration:

1. Download [AltServer](https://altstore.io/) on your computer
2. Connect iPad via USB → install AltStore through the system tray icon
3. Trust the developer certificate on iPad
4. Transfer the `.ipa` to your iPad (AirDrop, Files, etc.)
5. Open AltStore → **My Apps → +** → select the `.ipa`

#### Method 4: TestFlight (Paid Developer Account — $99/year)

The best distribution method for sharing with others:

1. In Xcode Organizer: **Distribute App → App Store Connect** → upload
2. In [App Store Connect](https://appstoreconnect.apple.com/), create a TestFlight build
3. Add testers by email (up to 10,000 external testers)
4. Testers install via the free [TestFlight app](https://apps.apple.com/app/testflight/id899247664)

### Free Apple ID Limitations

| Limitation | Detail |
|---|---|
| App expires after 7 days | Must re-sign with Sideloadly or refresh via AltStore |
| Max 3 sideloaded apps | AltStore counts as one, leaving 2 slots |
| No push notifications | Requires paid developer account |
| No TestFlight | Cannot distribute to other testers |

---

## 4. Network & Firewall Configuration

### Ports

| Port | Protocol | Service |
|------|----------|---------|
| 8787 | TCP (HTTP + WebSocket) | Relay server |

### Firewall Rules

If the relay server is behind a firewall:

```bash
# Linux (ufw)
sudo ufw allow 8787/tcp

# Windows
netsh advfirewall firewall add rule name="DeskBeam Relay" dir=in action=allow protocol=TCP localport=8787
```

### NAT Traversal

DeskBeam uses a WebSocket relay by default (all traffic routes through the server). For optional direct peer-to-peer connections via WebRTC, configure STUN/TURN:

```bash
# Environment variables on the relay server
STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
TURN_URL=turn:your-turn-server.com:3478
TURN_USERNAME=deskbeam
TURN_PASSWORD=your-turn-password
```

Clients fetch ICE configuration from `GET /api/ice-config`.

---

## 5. Monitoring & Logs

### Server Health Endpoint

```
GET /health → { "ok": true, "peersOnline": N, "activeSessions": N }
```

Use this for uptime monitoring (UptimeRobot, Healthchecks.io, etc.).

### Host Agent Logs

The host agent logs to stderr:
```
[DeskBeam] Connection lost (ConnectionClosed). Reconnecting in 3s…
[DeskBeam] Session started with iPad Pro (444555666)
[DeskBeam] Session ended (peer_disconnected)
[DeskBeam] Quality profile changed to: hd
```

### Configuration File

The host agent stores its config at `~/.deskbeam/config.json`:
```json
{
  "deskId": "482910374",
  "deviceSecret": "a1b2c3...",
  "deviceName": "MY-WORKSTATION"
}
```

The Desk ID persists across restarts. Delete this file to get a new ID.
