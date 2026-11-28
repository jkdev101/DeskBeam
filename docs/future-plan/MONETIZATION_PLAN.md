# DeskBeam — Monetization & Future Plan

DeskBeam is well-positioned to generate revenue in the remote-desktop market (alongside AnyDesk, Jump Desktop, Screens, and Splashtop), especially for **iPad power users**, **developers**, **remote workers**, and **IT support teams**.

---

## 1. Revenue Models

| Model | Pricing | Target Audience | Key Advantage |
|---|---|---|---|
| **A. iPad App Store (Freemium / Subscription)** | \$4.99/mo or \$29.99/yr (or \$14.99 one-time) | Solo iPad users, devs, students, traders | App Store built-in discovery & Apple Pay trust |
| **B. Remote Support SaaS (B2B)** | \$9–\$19/month per technician seat | IT support, PC repair shops, freelancers | High LTV; businesses pay for 1-click support links |
| **C. Self-Hosted / White-Label License** | \$49–\$199 one-time (Gumroad / LemonSqueezy) | Privacy-focused teams, agencies, schools | Zero relay server costs; fastest initial revenue |

**Recommended Strategy:** Launch **Model C** first for quick validation/sales, while building toward **Model A** (App Store) and **Model B** (B2B Support SaaS).

---

## 2. Technical Prerequisites Before Charging

Before charging paying customers, DeskBeam needs **zero-terminal installation**, **lower bandwidth costs**, and **production security**:

1. **One-Click Host Installers (Critical)**
   - **Windows:** Package `host-agent/deskbeam_host.py` into a signed `.exe` + installer (`PyInstaller` + Inno Setup) with a system-tray icon, auto-start on login, and a GUI for Desk ID / password / trusted users.
   - **macOS:** Package a `.dmg` app (`py2app` / `PyInstaller`) with guided Screen Recording & Accessibility permission prompts.
2. **Apple Developer Account (\$99/year)**
   - Required to publish the native iPadOS app on the **App Store** and integrate **StoreKit** In-App Purchases.
3. **Performance & Cost Optimization**
   - **WebRTC P2P Video + Audio:** Use the existing `/api/ice-config` endpoint to establish direct peer-to-peer H.264/VP8 streams, falling back to the WebSocket JPEG relay only behind strict NATs (cuts relay bandwidth costs by ~80%).
   - **Audio Streaming:** Capture and stream desktop audio to the iPad.
4. **Production Infrastructure & Security**
   - Host the relay server on an always-on VPS / cloud instance (\$5–\$10/mo on Hetzner, DigitalOcean, or Fly.io) with `wss://` TLS (avoiding free-tier sleep).
   - Add **rate limiting** and brute-force protection on `connect-request` and password checks.
   - Add **user accounts** (email/OAuth) + saved device address book synced across devices.
5. **Billing Integration**
   - **Web / SaaS / Self-Hosted:** Stripe or LemonSqueezy (handles global VAT/taxes).
   - **iPadOS Native App:** Apple StoreKit 2 (required by App Store rules for digital subscriptions inside iOS apps).

---

## 3. Phased Execution Roadmap

### Phase 1: Productize & Package (Weeks 1–3)
- Build Windows `.exe` tray app + installer and macOS `.dmg`.
- Implement **WebRTC P2P** video/audio with WebSocket fallback.
- Add user accounts, online/offline device list, and rate limiting on the relay server.
- Add landing page + pricing page.

### Phase 2: Free Beta & Validation (Weeks 4–5)
- Release free beta to **20–50 early users** in iPad and remote-work communities (`r/iPadOS`, `r/selfhosted`, IndieHackers, X/Twitter).
- Gather feedback on latency, touch/trackpad ergonomics, and keyboard UX.
- Record a crisp 60-second demo video (iPad controlling Windows & macOS) and collect testimonials.

### Phase 3: Launch & Monetize (Weeks 6–8)
- **App Store & Web Pro Launch:**
  - **Free Tier:** 1 device, LAN or limited cloud relay, standard quality.
  - **Pro Tier (\$4.99/mo or \$29.99/yr):** Unlimited devices, HD/60fps, audio, unattended access, priority cloud relay.
- **Self-Hosted Pro License (\$79 one-time):** Packaged Docker + custom branding guide on Gumroad / LemonSqueezy.
- **B2B Support Tier (\$15/seat/mo):** Branded 1-click customer support links + session audit logs.

---

## 4. Illustrative Revenue Projections

| Milestone | Mix | Estimated Monthly Revenue |
|---|---|---|
| **Early Traction** | 30 Pro (\$4.99/mo) + 10 Self-Hosted (\$79) | ~\$150/mo recurring + \$790 one-time |
| **Growing** | 150 Pro (\$4.99/mo) + 15 B2B seats (\$15/mo) | ~\$973/mo recurring |
| **Scale** | 500 Pro (\$4.99/mo) + 50 B2B seats (\$15/mo) | ~\$3,245/mo recurring |

*(With WebRTC P2P handling direct connections, relay server costs remain low — typically \$10–\$30/mo at early/growing scale.)*
