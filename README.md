# DeskBeam — AnyDesk-Style Remote Desktop for iPadOS, Windows & macOS

DeskBeam is a full remote-desktop ecosystem inspired by AnyDesk, built with:

1. **Signaling & Relay Server (`server/`)** — Node.js + WebSocket server providing 9-digit Desk ID pairing, interactive Accept/Reject consent, scrypt unattended-password authentication, WebRTC signaling (`rtc-offer` / `rtc-answer` / `rtc-ice`), and a low-overhead binary frame relay so connections work across the Internet behind NATs.
2. **iPad Safari PWA Viewer (`server/public/`)** — Built-in web client served directly by the relay server so you can connect from iPad Safari ("Add to Home Screen") immediately without waiting for Xcode.
3. **Cross-Platform Host Agent (`host-agent/`)** — Python desktop agent for **Windows**, **macOS**, and **Linux** that captures the screen, streams adaptive JPEG frames (`speed` / `balanced` / `hd`), injects mouse/scroll/keyboard events, and syncs clipboard.
4. **Native iPadOS App + ReplayKit Broadcast Extension (`ios-app/`)** — SwiftUI iPad app (`DeskBeam`) with Direct Touch & Trackpad modes, Apple Pencil/Magic Keyboard support, virtual special-keys bar (`Esc`, `Tab`, `Ctrl`, `Alt`, `Cmd/Win`, `Ctrl+Alt+Del`), and a `RPBroadcastSampleHandler` extension (`DeskBeamBroadcastExtension`) for sharing the iPad screen to another device.

> **Important iPadOS Platform Note:** Apple iPadOS allows system-wide **screen sharing** via ReplayKit (`RPBroadcastSampleHandler`), which DeskBeam implements, but iPadOS prohibits third-party apps from injecting OS-wide remote touch/mouse events *into* an iPad. Incoming connections to an iPad are therefore **view-only** (enforced by both the iPad extension and the relay server).

---

## 1. Run the Signaling & Relay Server (Node.js 18+)

```bash
cd server
npm install
npm test
npm start
```

Or with Docker:

```bash
docker compose up -d --build
```

For Internet access across networks, deploy `server/` behind a TLS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, Fly.io, or Railway) so clients connect over `wss://your-domain.example`.

---

## 2. Run the Cross-Platform Host Agent (Windows / macOS / Linux)

Requires **Python 3.10+**:

```bash
cd host-agent
pip install -r requirements.txt
python deskbeam_host.py --server ws://localhost:8787
```

Optional flags:
- `--password "your-secret"` — Enable unattended access without manual Accept/Reject prompt
- `--monitor 1` — Choose monitor index (`1` = primary)
- `--name "My Workstation"` — Custom device name

Run unit tests:

```bash
cd host-agent
python -m unittest discover -s tests
```

---

## 3. Build & Install the Native iPadOS App (Requires macOS + Xcode)

Because iOS/iPadOS binaries can only be compiled and signed with Xcode on macOS:

1. Copy the `ios-app/` folder to a Mac with Xcode 15+ and [XcodeGen](https://github.com/yonaskolb/XcodeGen) installed (`brew install xcodegen`).
2. Generate the Xcode project:
   ```bash
   cd ios-app
   xcodegen generate
   open DeskBeam.xcodeproj
   ```
3. In Xcode, select your Apple Developer Team in **Signing & Capabilities** for both the `DeskBeam` app target and `DeskBeamBroadcastExtension` target (keep the App Group `group.com.deskbeam.ipad` enabled on both).
4. Build & run on your iPad.
5. Open **Relay Settings** (gear icon) and set your relay server URL (`ws://<server-ip>:8787` on LAN, or `wss://your-domain.example` over the Internet).
6. Tap the **Broadcast** button on the **Share This iPad Screen** card to start ReplayKit streaming under your iPad's Broadcast Desk ID.
