# DeskBeam — Developer Guide

This document covers the architecture, local development setup (Windows, macOS, Linux, and iPadOS), protocol specification, testing, and CI/CD for all DeskBeam components.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                     DeskBeam Ecosystem                          │
│                                                                 │
│  ┌──────────────────┐    WebSocket     ┌──────────────────────┐ │
│  │  iPad App / PWA  │◄──────────────►  │  Signaling & Relay   │ │
│  │  (Viewer/Client) │   JSON + Binary  │  Server (Node.js)    │ │
│  └──────────────────┘                  └──────────┬───────────┘ │
│                                                   │             │
│                                        WebSocket  │             │
│                                                   ▼             │
│                                        ┌──────────────────────┐ │
│                                        │  Host Agent (Python) │ │
│                                        │  Win / macOS / Linux │ │
│                                        └──────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

### Component Responsibilities

| Component | Location | Language | Purpose |
|-----------|----------|----------|---------|
| **Relay Server** | `server/` | Node.js (ES modules) | WebSocket signaling, 9-digit Desk ID pairing, session consent flow, scrypt unattended-password auth, binary frame relay |
| **Web PWA** | `server/public/` | Vanilla JS/HTML/CSS | Browser-based viewer — works on iPad Safari as a full-screen PWA ("Add to Home Screen") |
| **Host Agent** | `host-agent/` | Python 3.10+ | Desktop screen capture (`mss` + `PIL.ImageGrab` fallback), adaptive JPEG streaming (default `hd`), mouse/keyboard/clipboard injection (`pynput`) |
| **iOS App** | `ios-app/` | Swift 5.9 / SwiftUI | Native iPadOS viewer with Direct Touch & Trackpad modes, Apple Pencil, Magic Keyboard support |
| **Broadcast Extension** | `ios-app/DeskBeamBroadcastExtension/` | Swift | ReplayKit `RPBroadcastSampleHandler` for sharing the iPad's own screen (view-only) |

---

## Prerequisites

| Tool | Version | Used By |
|------|---------|---------|
| Node.js | ≥ 18.0 | Server + tests |
| Python | ≥ 3.10 | Host Agent + unit tests |
| Xcode | ≥ 15.0 | iPadOS app (macOS only — or GitHub Actions `macos-15`) |
| XcodeGen | latest | Generates `.xcodeproj` from `ios-app/project.yml` |
| Docker | latest (optional) | Containerized relay server |

---

## Local Development Setup by Platform

### 1. Relay Server + Web PWA (Windows / macOS / Linux)

```bash
git clone https://github.com/jkdev101/DeskBeam.git
cd DeskBeam/server
npm install
npm test       # Run Node.js test suite
npm run dev    # Start with --watch on http://0.0.0.0:8787
```

**Environment variables:**

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8787` | HTTP + WebSocket listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs |
| `TURN_URL` | _(none)_ | Optional TURN relay URL |
| `TURN_USERNAME` | _(none)_ | TURN username |
| `TURN_PASSWORD` | _(none)_ | TURN password |

---

### 2. Host Agent on Windows

```powershell
# Install Python 3.12 if needed
winget install --id Python.Python.3.12 -e --accept-package-agreements --accept-source-agreements

cd DeskBeam\host-agent
python -m pip install -r requirements.txt

# Run unit tests
python -m unittest discover -s tests -v

# Run against local relay or Render relay
python deskbeam_host.py --server ws://localhost:8787
python deskbeam_host.py --server wss://deskbeam-relay.onrender.com
```

**CLI Flags:**
- `--server <url>` — Relay WebSocket URL (or `DESKBEAM_SERVER` env var)
- `--monitor <n>` — Monitor index (`1` = primary)
- `--password <secret>` — Unattended access password (or `DESKBEAM_PASSWORD` env var)
- `--auto-accept` — Auto-accept incoming sessions without prompt
- `--name <name>` — Custom device name

---

### 3. Host Agent on macOS

```bash
brew install python@3.12
cd DeskBeam/host-agent
pip3 install -r requirements.txt

# Run unit tests
python3 -m unittest discover -s tests -v

# Start host agent
python3 deskbeam_host.py --server wss://deskbeam-relay.onrender.com
```

> **macOS Permissions:** Grant **Screen Recording** and **Accessibility** to Terminal/Python in **System Settings → Privacy & Security**.

---

### 4. Host Agent on Linux

```bash
cd DeskBeam/host-agent
pip3 install -r requirements.txt

# Unit tests on headless Linux require xvfb-run (pynput imports X11 at module load)
xvfb-run -a python3 -m unittest discover -s tests -v

# Start host agent (requires active X11/Wayland session)
python3 deskbeam_host.py --server wss://deskbeam-relay.onrender.com
```

---

### 5. Native iPadOS App (macOS + Xcode or GitHub Actions)

```bash
brew install xcodegen
cd DeskBeam/ios-app
xcodegen generate
open DeskBeam.xcodeproj
```

1. In Xcode, set your **Development Team** under Signing & Capabilities for both `DeskBeam` and `DeskBeamBroadcastExtension`.
2. Keep App Group `group.com.deskbeam.ipad` enabled on both targets.
3. Build & run on your iPad (`Cmd+R`), or archive for `.ipa` export.

**CI Automated `.ipa` Build:**
Pushing to `main` triggers [`.github/workflows/build-ipa.yml`](../.github/workflows/build-ipa.yml), which:
1. Runs `npm test` and `python -m unittest` on `ubuntu-latest`.
2. Builds an unsigned `DeskBeam.ipa` on `macos-15` using `xcodegen` + `xcodebuild`.
3. Publishes `DeskBeam.ipa` to GitHub Releases (`tag: latest`).

---

## Project Structure

```
DeskBeam/
├── .github/workflows/
│   └── build-ipa.yml            # CI: tests + macOS .ipa build + GitHub Release
├── server/
│   ├── src/server.js            # HTTP + WebSocket signaling & binary relay
│   ├── public/
│   │   ├── index.html           # Web PWA shell
│   │   ├── app.js               # Client WebSocket, canvas scaling, iPad keyboard & touch
│   │   ├── styles.css           # Dark theme + 100dvh viewport layout
│   │   └── manifest.webmanifest # PWA manifest
│   ├── test/relay.test.js       # Node.js integration tests
│   ├── package.json
│   └── Dockerfile
├── host-agent/
│   ├── deskbeam_host.py         # Cross-platform screen capture & input injector
│   ├── start-deskbeam-host.bat  # Windows one-click launcher
│   ├── requirements.txt
│   └── tests/test_host_agent.py # Unit tests
├── ios-app/
│   ├── project.yml              # XcodeGen specification (iPad-only)
│   ├── DeskBeamApp/
│   │   ├── DeskBeamApp.swift
│   │   ├── Network/DeskBeamClient.swift
│   │   └── Views/
│   │       ├── HomeView.swift
│   │       ├── RemoteSessionView.swift
│   │       └── SystemBroadcastPicker.swift
│   ├── DeskBeamBroadcastExtension/
│   │   └── SampleHandler.swift
│   └── Shared/
│       └── DeskBeamProtocol.swift
├── docs/
│   ├── DEVELOPER.md             # This file
│   ├── USER.md                  # End-user setup & usage guide
│   └── DEPLOYMENT.md            # Production deployment guide
├── render.yaml                  # Render Blueprint (free tier Web Service)
├── docker-compose.yml
└── README.md
```

---

## Protocol Reference

### WebSocket Message Types

**Registration:**
```json
{
  "type": "register",
  "deskId": "482910374",
  "deviceSecret": "...",
  "deviceName": "My PC",
  "platform": "windows",
  "capabilities": { "viewScreen": true, "remoteControl": true, "clipboard": true }
}
```

**Session Flow:**
1. Caller sends `connect-request` → Server sends `connect-pending` to caller + `incoming-session` to target.
2. Target sends `session-response` (`accepted: true/false`).
3. If accepted: Server sends `session-accepted` to caller + `session-started` to target.
4. Either side sends `end-session` to terminate.
5. Client sends `heartbeat` every 20s to keep connections alive through reverse proxies.

**Binary Frame Relay:**
```
[1 byte: version=0x01][36 bytes: ASCII UUID session ID][N bytes: JPEG payload]
```

### Input Event Kinds

| Kind | Fields | Description |
|------|--------|-------------|
| `mouse_move` | `x`, `y` (`0.0`–`1.0`) | Move cursor |
| `mouse_click` | `x`, `y`, `button`, `clicks` | Click (`left`/`right`/`middle`) |
| `mouse_down` / `mouse_up` | `x`, `y`, `button` | Drag start/end |
| `mouse_scroll` | `dx`, `dy` | Scroll delta |
| `text` | `text` | Type Unicode/ASCII string |
| `key_press` | `key`, `mods` | Key with `ctrl`/`alt`/`meta`/`shift` |
| `key_combo` | `keys[]` | Simultaneous key combo (e.g. `["ctrl","alt","delete"]`) |

---

## Testing

### Server Tests
```bash
cd server
npm test
```

### Host Agent Tests
```bash
cd host-agent
python -m unittest discover -s tests -v
```
