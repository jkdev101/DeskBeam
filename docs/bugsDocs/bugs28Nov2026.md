# DeskBeam — Bug Report & Fixes (28 Nov 2026)

This document records all bugs identified across the DeskBeam **Relay Server**, **Web PWA**, **Host Agent (Python)**, and **iPadOS App (Swift/ReplayKit)**, along with their root causes and implemented solutions.

---

## 1. Relay Server (`server/src/server.js`)

### Bug 1.1: `generateDeskId()` passed a `Map` instead of a `Set`
- **Why / Impact:** Semantically wrong type passed to `generateDeskId(existingIds = new Set())`, risking breakage if `Set`-specific methods are used.
- **Root Cause:** `handleRegister()` passed `peers` (a `Map`) directly to `generateDeskId(peers)`.
- **Solution Implemented:** Updated `handleRegister()` to pass `new Set(peers.keys())`.

### Bug 1.2: Reconnecting device without `deviceSecret` forced into a new Desk ID
- **Why / Impact:** A reconnecting peer that omitted `deviceSecret` could unnecessarily receive a new Desk ID even when replacing a stale connection.
- **Root Cause:** `msg.deviceSecret !== existing.deviceSecret` evaluated `undefined !== storedSecret` as `true`.
- **Solution Implemented:** Guarded with `!msg.deviceSecret || msg.deviceSecret !== existing.deviceSecret`.

### Bug 1.3: Static file path prefix check lacked path resolution & separator guard
- **Why / Impact:** Relative `publicDir` paths or sibling directory names sharing a prefix (e.g., `public-backup`) could bypass `startsWith(path.resolve(publicDir))`.
- **Root Cause:** `filePath` was built with `path.join` instead of `path.resolve`, and compared without a trailing `path.sep`.
- **Solution Implemented:** Resolved both `resolvedPublic` and `filePath` with `path.resolve()` and checked `!filePath.startsWith(resolvedPublic + path.sep)`.

### Bug 1.4: `handleSessionResponse()` did not verify `session.status === 'pending'`
- **Why / Impact:** A duplicate or late `session-response` on an already-active session could re-trigger `session-accepted` / `session-started` or delete an active session.
- **Root Cause:** Only `session.targetId !== responderId` was checked.
- **Solution Implemented:** Added `session.status !== 'pending'` to the guard check.

---

## 2. Web PWA (`server/public/app.js`, `styles.css`, `index.html`)

### Bug 2.1: Accepting side never entered session (`session-started` unhandled)
- **Why / Impact:** When the Web PWA accepted an incoming connection, the server sent `session-started`, which the client ignored, leaving it stuck on the home screen.
- **Root Cause:** `handleMessage()` only handled `session-accepted` (caller side) and lacked `case 'session-started'`.
- **Solution Implemented:** Added `case 'session-started'` mapping `callerId`/`callerName`/`callerPlatform` to `enterSession()`.

### Bug 2.2: Idle WebSocket dropped by Render reverse proxy (`Session ended`)
- **Why / Impact:** Connections dropped while waiting for approval or during idle periods on cloud proxies (Render).
- **Root Cause:** The browser WebSocket client sent no periodic keepalive frames.
- **Solution Implemented:** Added a 20-second `heartbeat` interval on WebSocket `open` (cleared on `close`).

### Bug 2.3: iPad on-screen keyboard failed to type or dismiss
- **Why / Impact:** Tapping the **Keyboard** button either failed to send characters on iPadOS Safari or reopened immediately when trying to dismiss.
- **Root Cause:**
  1. `window`'s `keydown` handler called `e.preventDefault()` on all keys, blocking `beforeinput` / `input` events on iPadOS virtual keyboards.
  2. `.hidden-keyboard-input` used `pointer-events: none` and lacked `font-size: 16px`.
  3. Tapping the **Keyboard** button fired `pointerdown`/`mousedown`, blurring `hiddenKeyboardInput` before `click` ran, so `document.activeElement` was already false and `click` refocused it.
- **Solution Implemented:**
  1. Allowed non-special/unmodified keys in `hiddenKeyboardInput` to flow through `beforeinput` (`Backspace`/`Enter`) and `input` (`text`).
  2. Removed `pointer-events: none`, set `font-size: 16px`, and added `e.preventDefault()` on `pointerdown`/`mousedown` + tracked `keyboardOpen` state for clean show/dismiss toggling.

### Bug 2.4: Remote screen rendered smaller than iPad viewport
- **Why / Impact:** Lower-resolution or `Speed`/`Balanced` streams stayed small in the center of the iPad screen instead of filling it.
- **Root Cause:** `#remote-canvas` only had `max-width: 100%; max-height: 100%;` and `.session-view` used `100vh` instead of `100dvh`.
- **Solution Implemented:** Set `width: 100%; height: 100%; object-fit: contain;` and `height: 100dvh`, and updated `canvasNormalizedCoords()` to map touch coordinates accurately inside the `object-fit: contain` bounds.

### Bug 2.5: Stale session UI, frozen previous frame, and out-of-sync quality on reconnect/disconnect
- **Why / Impact:**
  - If WebSocket dropped mid-session, `activeSession` stayed stuck in the dead session view.
  - Leaving a session left the previous PC's last frame on the canvas, `activeMods` toggled on, `pointerDown` stuck, and `fpsCounter` frozen.
  - Starting a new session didn't sync the selected `qualityProfile` to the host.
- **Root Cause:** `leaveSession()` only hid the view, `close` didn't call `leaveSession()`, and `enterSession()` didn't send `quality`.
- **Solution Implemented:** Reset canvas (`ctx.clearRect`), `fpsCounter`, `activeMods`, `pointerDown`, `keyboardOpen` in `leaveSession()`, added `pointercancel` reset, called `leaveSession()` on WebSocket `close` when active, and sent `quality` in `enterSession()`.

---

## 3. Host Agent (`host-agent/deskbeam_host.py`)

### Bug 3.1: `mss` `BitBlt` failure crashed the screen-streaming loop silently
- **Why / Impact:** On Windows VMs or during UAC/display transitions, `sct.grab()` threw `ScreenShotError: BitBlt`, killing `_capture_loop` without logging or recovering, leaving the viewer with a black screen.
- **Root Cause:** `_capture_loop()` was launched as a background `asyncio.Task` with no `try/except` or fallback capture method.
- **Solution Implemented:** Wrapped frame capture/send in `try/except` with error logging and automatic `PIL.ImageGrab.grab()` fallback.

### Bug 3.2: `ImageGrab.grab(..., all_screens=True)` non-portable outside Windows
- **Why / Impact:** `all_screens=True` is Windows-specific in Pillow and can raise errors on macOS/Linux fallback paths.
- **Root Cause:** `all_screens=True` was passed unconditionally.
- **Solution Implemented:** Guarded `all_screens=True` behind `if platform.system() == "Windows":`.

### Bug 3.3: Negative `--monitor` index could wrap to last monitor
- **Why / Impact:** Passing `--monitor -1` selected `sct.monitors[-1]` instead of clamping to `0`.
- **Root Cause:** `min(self.monitor_index, len(sct.monitors) - 1)` had no lower bound.
- **Solution Implemented:** Clamped with `max(0, min(self.monitor_index, len(sct.monitors) - 1))`.

---

## 4. iPadOS App & Broadcast Extension (`ios-app/`)

### Bug 4.1: Missing `import Combine` in `DeskBeamClient.swift`
- **Why / Impact:** Compilation failed on Xcode because `ObservableObject` and `@Published` require `Combine` (not re-exported by `Foundation`).
- **Root Cause:** Only `Foundation` and `UIKit` were imported.
- **Solution Implemented:** Added `import Combine` to `DeskBeamClient.swift`.

### Bug 4.2: Missing `session-started` handler in `DeskBeamClient.swift`
- **Why / Impact:** When the iPad acted as the target of a connection, it received `session-started` and never transitioned to `ActiveRemoteSession`.
- **Root Cause:** `handleJSONText` only handled `session-accepted`.
- **Solution Implemented:** Added `case "session-started"` creating an `ActiveRemoteSession` from caller info.

### Bug 4.3: Missing bundle version keys & iPhone target in `project.yml`
- **Why / Impact:** App extension embedding requires matching bundle versions across targets, and `TARGETED_DEVICE_FAMILY: "1,2"` included iPhone despite being an iPad app.
- **Root Cause:** `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` were omitted and `TARGETED_DEVICE_FAMILY` was `"1,2"`.
- **Solution Implemented:** Added `MARKETING_VERSION: "1.0.0"`, `CURRENT_PROJECT_VERSION: "1"`, and set `TARGETED_DEVICE_FAMILY: "2"`.

### Bug 4.4: `qualityProfile` not synced on `session-accepted` in `DeskBeamClient.swift`
- **Why / Impact:** Non-default quality selections were not sent to the host when starting a new session.
- **Root Cause:** `session-accepted` did not call `setQualityProfile(qualityProfile)`.
- **Solution Implemented:** Called `setQualityProfile(qualityProfile)` inside `case "session-accepted"`.

### Bug 4.5: Synchronous `becomeFirstResponder()` during SwiftUI `updateUIView`
- **Why / Impact:** Updating first responder synchronously inside `RemoteCanvasRepresentable.updateUIView` can trigger SwiftUI state-modification warnings or fail before attachment.
- **Root Cause:** Direct calls in `updateUIView`.
- **Solution Implemented:** Wrapped responder updates in `DispatchQueue.main.async { ... }`.

### Bug 4.6: Thread-safety race condition in `SampleHandler.swift`
- **Why / Impact:** `activeSessionIds` (`Set<String>`) and `isEncodingFrame` (`Bool`) were read/mutated concurrently from ReplayKit's video thread, `encodeQueue`, and `URLSession` receive callbacks, risking `EXC_BAD_ACCESS` crashes.
- **Root Cause:** Unsynchronized shared mutable state across threads.
- **Solution Implemented:** Added `stateLock = NSLock()` around all reads/writes to `activeSessionIds`, `lastFrameSentAt`, and `isEncodingFrame`.
