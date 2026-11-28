# DeskBeam — User Guide

DeskBeam is a free, open-source remote desktop app inspired by AnyDesk. It lets you view and control your **Windows PC**, **macOS Mac**, or **Linux** computer from your **iPad** — over your local network or the Internet.

---

## How It Works

```
Your iPad  ◄───── WebSocket ─────►  Relay Server  ◄───── WebSocket ─────►  Your PC / Mac
(Viewer)         (frames + input)   (Render/LAN)         (screen capture)   (Host Agent)
```

1. The **Host Agent** runs on the Windows PC or Mac you want to control and streams your screen.
2. The **Relay Server** pairs devices using 9-digit Desk IDs (e.g. `https://deskbeam-relay.onrender.com`).
3. Your **iPad** connects via **Safari PWA** (no install required) or the **native iPadOS `.ipa` app**.

---

## 1. Windows PC Setup (Host)

Run these commands in **PowerShell** on the Windows PC you want to control:

```powershell
# 1. Install Git and Python 3.12 (skip if already installed)
winget install --id Git.Git -e --accept-package-agreements --accept-source-agreements
winget install --id Python.Python.3.12 -e --accept-package-agreements --accept-source-agreements

# 2. Clone DeskBeam (restart PowerShell first if git/python were just installed)
git clone https://github.com/jkdev101/DeskBeam.git
cd DeskBeam\host-agent

# 3. Install dependencies
python -m pip install -r requirements.txt

# 4. Start the Host Agent (connects to Render relay)
python deskbeam_host.py --server wss://deskbeam-relay.onrender.com
```

> **Quick Launcher:** On Windows, you can also double-click `host-agent\start-deskbeam-host.bat` anytime after setup.

**Optional — Pre-create Seamless Users on PC/Mac (Max 3 Users, No Approval Popup Needed):**
```powershell
# Interactive setup wizard (create up to 3 username + password pairs):
python deskbeam_host.py --setup-users --server wss://deskbeam-relay.onrender.com

# Or add users directly via CLI:
python deskbeam_host.py --add-user alice:pass123 --add-user bob:pass456 --server wss://deskbeam-relay.onrender.com

# List or remove configured users:
python deskbeam_host.py --list-users
python deskbeam_host.py --remove-user bob
```

**Optional — Single Unattended Password (no username needed):**
```powershell
python deskbeam_host.py --server wss://deskbeam-relay.onrender.com --password "your-secret"
```

You will see your 9-digit Desk ID:
```
=== DeskBeam Host Ready ===
Your Desk ID : 562 799 940
Device Name  : MY-PC
Relay Server : wss://deskbeam-relay.onrender.com
Waiting for incoming connections…
```

---

## 2. macOS Setup (Host)

Run these commands in **Terminal** on the Mac you want to control (Python 3.10+ required):

```bash
# 1. Install Homebrew + Python 3.12 (skip if already installed)
brew install python@3.12

# 2. Clone DeskBeam
git clone https://github.com/jkdev101/DeskBeam.git
cd DeskBeam/host-agent

# 3. Install dependencies
pip3 install -r requirements.txt

# 4. Start the Host Agent
python3 deskbeam_host.py --server wss://deskbeam-relay.onrender.com
```

### Required macOS Permissions
Open **System Settings → Privacy & Security** and grant access to **Terminal** (or Python):
1. **Screen Recording** — required so DeskBeam can capture your Mac display.
2. **Accessibility** — required so DeskBeam can move the mouse and type keys remotely.

*(If `tkinter` is not installed on your Mac's Python, incoming connection prompts appear in Terminal as `[y/N]`, or use `--password "your-secret"` for unattended access.)*

---

## 3. iPad Setup (Client / Viewer)

### Option A: iPad Safari PWA (Recommended — Free, No Expiry)
1. Open **Safari** on your iPad and go to your relay URL:
   `https://deskbeam-relay.onrender.com` *(or `http://<your-pc-ip>:8787` on LAN)*
2. Tap the **Share** button → **Add to Home Screen** → **Add** to install it as a full-screen app.
3. Open **DeskBeam** from your Home Screen.
4. Enter the **9-digit Desk ID** shown on your PC/Mac and tap **Connect**.
5. Click **Yes** on the incoming connection popup on your PC/Mac (or enter your unattended password).

### Option B: Native iPadOS App (`.ipa` via Sideloadly / AltStore)
1. Download `DeskBeam.ipa` from [GitHub Releases](https://github.com/jkdev101/DeskBeam/releases/download/latest/DeskBeam.ipa).
2. On a Windows PC or Mac, install **Sideloadly** (Windows requires desktop iTunes & iCloud from Apple's website, not Microsoft Store).
3. Connect your iPad via USB, drag `DeskBeam.ipa` into Sideloadly, enter your **free Apple ID**, and click **Start**.
4. On your iPad: **Settings → General → VPN & Device Management → Trust** your Apple ID.
5. Open **DeskBeam** → tap **Relay Settings (⚙️)** → set server URL to `wss://deskbeam-relay.onrender.com` → tap **Save & Reconnect**.

*(Free Apple ID apps expire every 7 days and must be re-signed or refreshed via AltStore.)*

---

## 4. Controls & Features on iPad

### Touch, Mouse & Trackpad
| Gesture / Button | Action |
|---|---|
| **Tap** | Left-click |
| **Touch: Direct** | Tap anywhere on screen to click that exact spot |
| **Touch: Trackpad** | Slide finger to move cursor like a laptop trackpad; tap to click |
| **Two-Finger Tap** | Right-click |
| **Two-Finger Drag** | Scroll |
| **Pinch (native app)** | Zoom in/out |

### Keyboard & Special Keys
- Tap **Keyboard** in the top toolbar to **show** the iPad on-screen keyboard; tap **Keyboard** again to **dismiss** it.
- Hardware keyboards (Magic Keyboard / Bluetooth) work automatically.
- Bottom bar provides `Esc`, `Tab`, `Ctrl`, `Alt`, `Cmd/Win` (toggle modifiers), `Bksp`, `Enter`, `← ↑ ↓ →`, and `Ctrl+Alt+Del`.

### Quality Profiles
Defaults to **HD** (`100%` scale, `82` JPEG quality). Tap **Quality: HD** in the toolbar to cycle:

| Profile | Scale | JPEG Quality | Best For |
|---|---|---|---|
| **HD** *(default)* | 100% | 82 | Crisp text & detail work |
| **Speed** | 55% | 45 | Slow networks |
| **Balanced** | 75% | 65 | Moderate bandwidth |

### Clipboard Sync
- Tap **Clipboard** in the top toolbar to send your iPad's clipboard text to the remote PC/Mac.

### iPad Screen Sharing (Native `.ipa` Only)
1. On the Home screen, tap the **Broadcast** button on the **Share This iPad Screen** card.
2. Select **DeskBeam Screen Share** → **Start Broadcast**.
3. Share the displayed Broadcast Desk ID. *(iPad screen sharing is view-only due to iPadOS restrictions.)*

---

## 5. Self-Hosting Your Own Relay Server (Optional)

If you want to run your own relay server instead of Render:

```bash
git clone https://github.com/jkdev101/DeskBeam.git
cd DeskBeam/server
npm install
npm start
# Listening on http://0.0.0.0:8787
```

Or with Docker:
```bash
docker compose up -d --build
```

---

## Troubleshooting

| Problem | Solution |
|---|---|
| `Waiting for accept` but no popup on PC | Make sure `deskbeam_host.py` is running in a visible desktop terminal (not a hidden background service), or use `--password "secret"`. |
| `Session ended` right after clicking Yes | Wait ~30s for Render free tier to wake up, refresh the browser, and reconnect. |
| Keyboard not typing or won't close | Tap the **Keyboard** button in the top toolbar to open/dismiss the iPad keyboard. |
| Mac host shows black screen or clicks don't work | Grant **Screen Recording** and **Accessibility** permissions in **System Settings → Privacy & Security**. |
| Windows `mss` BitBlt error on VM | DeskBeam automatically falls back to `PIL.ImageGrab` when `mss` fails. |
