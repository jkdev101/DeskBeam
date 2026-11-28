import SwiftUI
import UIKit

struct RemoteSessionView: View {
    @ObservedObject var client: DeskBeamClient
    @State private var activeMods: Set<String> = []
    @State private var showKeyboard = false

    var body: some View {
        VStack(spacing: 0) {
            topToolbar

            ZStack {
                Color.black.ignoresSafeArea()

                RemoteCanvasRepresentable(
                    image: client.currentFrame,
                    touchMode: client.touchMode,
                    showKeyboard: $showKeyboard,
                    onEvent: { client.sendInputEvent($0) }
                )
            }

            specialKeysStrip
        }
    }

    private var topToolbar: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(client.activeSession?.targetName ?? "Remote Session")
                    .font(.subheadline.weight(.semibold))
                Text("\(formatDeskId(client.activeSession?.targetId ?? "")) · \(client.fps) fps")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button {
                client.touchMode = (client.touchMode == .direct) ? .trackpad : .direct
            } label: {
                Label(client.touchMode.label, systemImage: client.touchMode == .direct ? "hand.tap" : "rectangle.and.hand.point.up.left")
                    .font(.caption.weight(.semibold))
            }
            .buttonStyle(.bordered)

            Menu {
                ForEach(QualityProfile.allCases) { profile in
                    Button {
                        client.setQualityProfile(profile)
                    } label: {
                        HStack {
                            Text(profile.label)
                            if client.qualityProfile == profile {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
            } label: {
                Label(client.qualityProfile.label, systemImage: "dial.medium")
                    .font(.caption.weight(.semibold))
            }
            .buttonStyle(.bordered)

            Button {
                if let text = UIPasteboard.general.string {
                    client.sendClipboardText(text)
                }
            } label: {
                Image(systemName: "doc.on.clipboard")
            }
            .buttonStyle(.bordered)

            Button {
                showKeyboard.toggle()
            } label: {
                Image(systemName: "keyboard")
            }
            .buttonStyle(.bordered)

            Button(role: .destructive) {
                client.endActiveSession()
            } label: {
                Text("Disconnect")
                    .font(.caption.weight(.bold))
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color(red: 0.08, green: 0.1, blue: 0.13))
    }

    private var specialKeysStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                keyButton("Esc", key: "Escape")
                keyButton("Tab", key: "Tab")
                modButton("Ctrl", mod: "ctrl")
                modButton("Alt", mod: "alt")
                modButton("Cmd/Win", mod: "meta")
                keyButton("Bksp", key: "Backspace")
                keyButton("Enter", key: "Enter")
                keyButton("←", key: "ArrowLeft")
                keyButton("↑", key: "ArrowUp")
                keyButton("↓", key: "ArrowDown")
                keyButton("→", key: "ArrowRight")
                Button("Ctrl+Alt+Del") {
                    client.sendInputEvent(["kind": "key_combo", "keys": ["ctrl", "alt", "delete"]])
                }
                .buttonStyle(.bordered)
                .font(.caption.weight(.semibold))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
        .background(Color(red: 0.08, green: 0.1, blue: 0.13))
    }

    private func keyButton(_ title: String, key: String) -> some View {
        Button(title) {
            client.sendInputEvent([
                "kind": "key_press",
                "key": key,
                "mods": [
                    "ctrl": activeMods.contains("ctrl"),
                    "alt": activeMods.contains("alt"),
                    "meta": activeMods.contains("meta"),
                ],
            ])
        }
        .buttonStyle(.bordered)
        .font(.caption.weight(.semibold))
    }

    private func modButton(_ title: String, mod: String) -> some View {
        let isOn = activeMods.contains(mod)
        return Button(title) {
            if isOn { activeMods.remove(mod) } else { activeMods.insert(mod) }
        }
        .buttonStyle(.borderedProminent)
        .tint(isOn ? .red : Color(white: 0.2))
        .font(.caption.weight(.semibold))
    }
}

struct RemoteCanvasRepresentable: UIViewRepresentable {
    let image: UIImage?
    let touchMode: TouchInputMode
    @Binding var showKeyboard: Bool
    let onEvent: ([String: Any]) -> Void

    func makeUIView(context: Context) -> RemoteCanvasUIView {
        let view = RemoteCanvasUIView()
        view.onEvent = onEvent
        return view
    }

    func updateUIView(_ uiView: RemoteCanvasUIView, context: Context) {
        uiView.imageView.image = image
        uiView.touchMode = touchMode
        uiView.onEvent = onEvent
        DispatchQueue.main.async {
            if showKeyboard && !uiView.isFirstResponder {
                uiView.becomeFirstResponder()
            } else if !showKeyboard && uiView.isFirstResponder {
                uiView.resignFirstResponder()
            }
        }
    }
}

final class RemoteCanvasUIView: UIView, UIKeyInput {
    let imageView = UIImageView()
    var touchMode: TouchInputMode = .direct
    var onEvent: (([String: Any]) -> Void)?

    private var cursorNorm = CGPoint(x: 0.5, y: 0.5)
    private var lastPanPoint: CGPoint?
    private var currentScale: CGFloat = 1.0

    var hasText: Bool { true }

    override var canBecomeFirstResponder: Bool { true }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        imageView.contentMode = .scaleAspectFit
        imageView.isUserInteractionEnabled = true
        addSubview(imageView)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        let twoFingerTap = UITapGestureRecognizer(target: self, action: #selector(handleRightClick(_:)))
        twoFingerTap.numberOfTouchesRequired = 2
        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        pan.maximumNumberOfTouches = 2
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))

        addGestureRecognizer(tap)
        addGestureRecognizer(twoFingerTap)
        addGestureRecognizer(pan)
        addGestureRecognizer(pinch)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        imageView.frame = bounds
    }

    func insertText(_ text: String) {
        if text == "\n" {
            onEvent?(["kind": "key_press", "key": "Enter"])
        } else {
            onEvent?(["kind": "text", "text": text])
        }
    }

    func deleteBackward() {
        onEvent?(["kind": "key_press", "key": "Backspace"])
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        for press in presses {
            guard let key = press.key else { continue }
            let mods: [String: Bool] = [
                "ctrl": key.modifierFlags.contains(.control),
                "alt": key.modifierFlags.contains(.alternate),
                "meta": key.modifierFlags.contains(.command),
                "shift": key.modifierFlags.contains(.shift),
            ]
            if let mapped = mapUIKeyCode(key.keyCode) {
                onEvent?(["kind": "key_press", "key": mapped, "mods": mods])
            } else if !key.charactersIgnoringModifiers.isEmpty {
                onEvent?(["kind": "key_press", "key": key.charactersIgnoringModifiers, "mods": mods])
            }
        }
    }

    private func mapUIKeyCode(_ code: UIKeyboardHIDUsage) -> String? {
        switch code {
        case .keyboardEscape: return "Escape"
        case .keyboardTab: return "Tab"
        case .keyboardReturnOrEnter: return "Enter"
        case .keyboardDeleteOrBackspace: return "Backspace"
        case .keyboardDeleteForward: return "Delete"
        case .keyboardUpArrow: return "ArrowUp"
        case .keyboardDownArrow: return "ArrowDown"
        case .keyboardLeftArrow: return "ArrowLeft"
        case .keyboardRightArrow: return "ArrowRight"
        default: return nil
        }
    }

    @objc private func handleTap(_ gr: UITapGestureRecognizer) {
        let pt = gr.location(in: imageView)
        if touchMode == .direct {
            cursorNorm = normalizedImagePoint(pt)
        }
        onEvent?(["kind": "mouse_click", "x": cursorNorm.x, "y": cursorNorm.y, "button": "left"])
    }

    @objc private func handleRightClick(_ gr: UITapGestureRecognizer) {
        let pt = gr.location(in: imageView)
        if touchMode == .direct {
            cursorNorm = normalizedImagePoint(pt)
        }
        onEvent?(["kind": "mouse_click", "x": cursorNorm.x, "y": cursorNorm.y, "button": "right"])
    }

    @objc private func handlePan(_ gr: UIPanGestureRecognizer) {
        if gr.numberOfTouches == 2 {
            let translation = gr.translation(in: self)
            gr.setTranslation(.zero, in: self)
            onEvent?(["kind": "mouse_scroll", "dx": Int(translation.x / 8), "dy": Int(translation.y / 8)])
            return
        }

        let pt = gr.location(in: imageView)
        switch gr.state {
        case .began:
            lastPanPoint = pt
            if touchMode == .direct {
                cursorNorm = normalizedImagePoint(pt)
                onEvent?(["kind": "mouse_down", "x": cursorNorm.x, "y": cursorNorm.y, "button": "left"])
            }
        case .changed:
            if touchMode == .direct {
                cursorNorm = normalizedImagePoint(pt)
                onEvent?(["kind": "mouse_move", "x": cursorNorm.x, "y": cursorNorm.y])
            } else if let prev = lastPanPoint {
                let dx = (pt.x - prev.x) / max(1, imageView.bounds.width) * 1.4
                let dy = (pt.y - prev.y) / max(1, imageView.bounds.height) * 1.4
                cursorNorm = CGPoint(
                    x: min(1, max(0, cursorNorm.x + dx)),
                    y: min(1, max(0, cursorNorm.y + dy))
                )
                lastPanPoint = pt
                onEvent?(["kind": "mouse_move", "x": cursorNorm.x, "y": cursorNorm.y])
            }
        case .ended, .cancelled:
            if touchMode == .direct {
                onEvent?(["kind": "mouse_up", "x": cursorNorm.x, "y": cursorNorm.y, "button": "left"])
            }
            lastPanPoint = nil
        default:
            break
        }
    }

    @objc private func handlePinch(_ gr: UIPinchGestureRecognizer) {
        if gr.state == .changed {
            currentScale = min(4.0, max(1.0, currentScale * gr.scale))
            imageView.transform = CGAffineTransform(scaleX: currentScale, y: currentScale)
            gr.scale = 1.0
        }
    }

    private func normalizedImagePoint(_ point: CGPoint) -> CGPoint {
        guard let img = imageView.image, imageView.bounds.width > 0, imageView.bounds.height > 0 else {
            return CGPoint(x: 0.5, y: 0.5)
        }
        let viewSize = imageView.bounds.size
        let imgAspect = img.size.width / max(1, img.size.height)
        let viewAspect = viewSize.width / max(1, viewSize.height)

        var drawRect = imageView.bounds
        if imgAspect > viewAspect {
            let h = viewSize.width / imgAspect
            drawRect = CGRect(x: 0, y: (viewSize.height - h) / 2, width: viewSize.width, height: h)
        } else {
            let w = viewSize.height * imgAspect
            drawRect = CGRect(x: (viewSize.width - w) / 2, y: 0, width: w, height: viewSize.height)
        }

        let nx = min(1, max(0, (point.x - drawRect.minX) / max(1, drawRect.width)))
        let ny = min(1, max(0, (point.y - drawRect.minY) / max(1, drawRect.height)))
        return CGPoint(x: nx, y: ny)
    }
}
