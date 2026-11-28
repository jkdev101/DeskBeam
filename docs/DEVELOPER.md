# DeskBeam — Developer Guide

This document covers the architecture, local development setup, testing, and contribution guidelines for all DeskBeam components.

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
| **Web PWA** | `server/public/` | Vanilla JS/HTML/CSS | Browser-based viewer — works on iPad Safari as a PWA ("Add to Home Screen") |
| **Host Agent** | `host-agent/` | Python 3.10+ | Desktop screen capture (mss), adaptive JPEG streaming, mouse/keyboard/clipboard injection (pynput) |
| **iOS App** | `ios-app/` | Swift 5.9 / SwiftUI | Native iPadOS viewer with Direct Touch & Trackpad modes, Apple Pencil, Magic Keyboard support |
| **Broadcast Extension** | `ios-app/DeskBeamBroadcastExtension/` | Swift | ReplayKit `RPBroadcastSampleHandler` for sharing the iPad's own screen (view-only) |

---

## Prerequisites

| Tool | Version | Used By |
|------|---------|---------|
| Node.js | ≥ 18.0 | Server + tests |
| Python | ≥ 3.10 | Host Agent |
| Xcode | ≥ 15.0 | iOS app (macOS only) |
| XcodeGen | latest | Generate `.xcodeproj` from `project.yml` |
| Docker | latest (optional) | Containerized relay server |

---

## Local Development

### Relay Server

```bash
cd server
npm install
npm run dev    # Starts with --watch for auto-reload
```

The server listens on `http://0.0.0.0:8787` by default. The web PWA is served from `/`.

**Environment variables:**

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8787` | Server listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs |
| `TURN_URL` | _(none)_ | Optional TURN relay URL |
| `TURN_USERNAME` | _(none)_ | TURN credential |
| `TURN_PASSWORD` | _(none)_ | TURN credential |

### Host Agent

```bash
cd host-agent
pip install -r requirements.txt
python deskbeam_host.py --server ws://localhost:8787
```

**Flags:** `--monitor 1` (monitor index), `--password "..."` (unattended), `--auto-accept`, `--name "My PC"`.

### iOS App

```bash
cd ios-app
xcodegen generate
open DeskBeam.xcodeproj
```

Set your Development Team in Xcode for both targets. The app uses App Group `group.com.deskbeam.ipad` to share settings between the main app and the Broadcast Extension.

---

## Project Structure

```
DeskBeam/
├── server/
│   ├── src/server.js           # HTTP + WebSocket server (single file)
│   ├── public/
│   │   ├── index.html          # Web PWA shell
│   │   ├── app.js              # Client-side WebSocket + canvas logic
│   │   ├── styles.css           # Dark theme UI
│   │   └── manifest.webmanifest # PWA manifest
│   ├── test/relay.test.js       # Node.js test runner integration tests
│   ├── package.json
│   └── Dockerfile
├── host-agent/
│   ├── deskbeam_host.py         # Cross-platform host agent (single file)
│   ├── requirements.txt
│   └── tests/test_host_agent.py # Unit tests
├── ios-app/
│   ├── project.yml              # XcodeGen project definition
│   ├── DeskBeamApp/
│   │   ├── DeskBeamApp.swift              # App entry point
│   │   ├── Network/DeskBeamClient.swift   # WebSocket client + state
│   │   └── Views/
│   │       ├── HomeView.swift             # Home screen UI
│   │       ├── RemoteSessionView.swift    # Active session canvas + gestures
│   │       └── SystemBroadcastPicker.swift # ReplayKit picker wrapper
│   ├── DeskBeamBroadcastExtension/
│   │   └── SampleHandler.swift            # ReplayKit broadcast handler
│   └── Shared/
│       └── DeskBeamProtocol.swift          # Shared types, protocol, settings
├── docs/
│   ├── DEVELOPER.md             # This file
│   ├── USER.md                  # End-user guide
│   └── DEPLOYMENT.md            # Production deployment guide
├── docker-compose.yml
└── README.md
```

---

## Protocol Reference

### WebSocket Message Types

**Registration:**
```json
{ "type": "register", "deskId": "482910374", "deviceSecret": "...", "deviceName": "My PC", "platform": "windows", "capabilities": { "viewScreen": true, "remoteControl": true, "clipboard": true } }
```

**Session Flow:**
1. Caller sends `connect-request` → Server sends `connect-pending` to caller + `incoming-session` to target
2. Target sends `session-response` (accepted/rejected)
3. If accepted: Server sends `session-accepted` to caller + `session-started` to target
4. Either side sends `end-session` to terminate

**Binary Frame Relay:**
```
[1 byte: version=0x01][36 bytes: ASCII UUID session ID][N bytes: JPEG payload]
```

### Input Event Kinds

| Kind | Fields | Description |
|------|--------|-------------|
| `mouse_move` | `x`, `y` (0.0–1.0) | Move cursor |
| `mouse_click` | `x`, `y`, `button`, `clicks` | Click |
| `mouse_down` / `mouse_up` | `x`, `y`, `button` | Drag start/end |
| `mouse_scroll` | `dx`, `dy` | Scroll delta |
| `text` | `text` | Type string |
| `key_press` | `key`, `mods` | Key with modifiers |
| `key_combo` | `keys[]` | Simultaneous key combo |

---

## Testing

### Server Tests

```bash
cd server
npm test
# Runs: node --test test/*.test.js
```

Tests cover:
- Desk ID generation & normalization
- Password hashing (scrypt) & timing-safe verification
- Full interactive pairing flow (register → connect → accept → relay)
- Binary frame relay
- Unattended password authentication
- View-only permission enforcement for iPad screen share
- Disconnect cleanup

### Host Agent Tests

```bash
cd host-agent
python -m unittest discover -s tests
```

Tests cover:
- Binary frame packet header construction
- Normalized coordinate mapping with multi-monitor offsets
- Key resolution (special keys, aliases, single chars)
- Config file persistence

---

## Code Style & Conventions

- **Server:** ES modules, no transpiler, single-file design. Uses Node.js built-in test runner.
- **Python:** Type hints, asyncio, dataclasses. Follows PEP 8.
- **Swift:** SwiftUI with `@MainActor` isolation. `ObservableObject` pattern for state. Shared protocol types in `Shared/`.
- **No external frameworks** beyond the essentials (ws, mss, Pillow, pynput, pyperclip).

---

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes and add tests
4. Run all test suites before submitting
5. Open a Pull Request with a clear description
