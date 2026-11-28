import CoreImage
import QuartzCore
import ReplayKit
import UIKit

final class SampleHandler: RPBroadcastSampleHandler {
    private let encodeQueue = DispatchQueue(label: "com.deskbeam.broadcast.encode", qos: .userInitiated)
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let urlSession = URLSession(configuration: .default)

    private let stateLock = NSLock()
    private var webSocketTask: URLSessionWebSocketTask?
    private var activeSessionIds = Set<String>()
    private var lastFrameSentAt = CFTimeInterval(0)
    private let minFrameInterval: CFTimeInterval = 1.0 / 15.0 // Keep ReplayKit memory & CPU safe
    private var isEncodingFrame = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        let store = SharedSettingsStore.shared
        store.isBroadcasting = true

        guard let url = URL(string: store.serverURL) else { return }
        let task = urlSession.webSocketTask(with: url)
        webSocketTask = task
        task.resume()
        receiveLoop(on: task)

        var registerPayload: [String: Any] = [
            "type": "register",
            "deskId": store.broadcastDeskId,
            "deviceSecret": store.deviceSecret + "-broadcast",
            "deviceName": "\(UIDevice.current.name) (iPad Screen)",
            "platform": "ipados",
            "capabilities": [
                "viewScreen": true,
                "remoteControl": false, // iPadOS prohibits OS-wide remote touch injection
                "clipboard": true,
            ],
        ]
        if !store.broadcastPassword.isEmpty {
            registerPayload["unattendedPassword"] = store.broadcastPassword
        }
        sendJSON(registerPayload)
    }

    override func broadcastPaused() {}
    override func broadcastResumed() {}

    override func broadcastFinished() {
        let store = SharedSettingsStore.shared
        store.isBroadcasting = false
        stateLock.lock()
        let sessionsToEnd = activeSessionIds
        activeSessionIds.removeAll()
        stateLock.unlock()
        for sid in sessionsToEnd {
            sendJSON(["type": "end-session", "sessionId": sid])
        }
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video,
              let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return
        }

        let now = CACurrentMediaTime()
        stateLock.lock()
        let hasSessions = !activeSessionIds.isEmpty
        let canEncode = hasSessions && (now - lastFrameSentAt >= minFrameInterval) && !isEncodingFrame
        if canEncode {
            lastFrameSentAt = now
            isEncodingFrame = true
        }
        stateLock.unlock()
        guard canEncode else { return }

        encodeQueue.async { [weak self] in
            guard let self else { return }
            defer {
                self.stateLock.lock()
                self.isEncodingFrame = false
                self.stateLock.unlock()
            }

            autoreleasepool {
                var ciImage = CIImage(cvPixelBuffer: pixelBuffer)
                let maxWidth: CGFloat = 1280
                if ciImage.extent.width > maxWidth {
                    let scale = maxWidth / ciImage.extent.width
                    ciImage = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                }
                guard let cgImage = self.ciContext.createCGImage(ciImage, from: ciImage.extent),
                      let jpegData = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.55) else {
                    return
                }

                self.stateLock.lock()
                let sessions = self.activeSessionIds
                self.stateLock.unlock()

                for sessionId in sessions {
                    if let packet = RelayPacket.encode(sessionId: sessionId, payload: jpegData) {
                        self.webSocketTask?.send(.data(packet)) { _ in }
                    }
                }
            }
        }
    }

    private func receiveLoop(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self, self.webSocketTask === task else { return }
            if case .success(let msg) = result {
                if case .string(let text) = msg {
                    self.handleMessage(text)
                }
                self.receiveLoop(on: task)
            }
        }
    }

    private func handleMessage(_ text: String) {
        guard let data = text.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }

        switch type {
        case "registered":
            if let deskId = msg["deskId"] as? String {
                SharedSettingsStore.shared.broadcastDeskId = deskId
            }

        case "incoming-session":
            // While actively broadcasting via Control Center / ReplayKit, accept incoming viewers
            if let sessionId = msg["sessionId"] as? String {
                sendJSON([
                    "type": "session-response",
                    "sessionId": sessionId,
                    "accepted": true,
                    "permissions": ["remoteControl": false, "clipboard": true],
                ])
            }

        case "session-started":
            if let sessionId = msg["sessionId"] as? String {
                stateLock.lock()
                activeSessionIds.insert(sessionId)
                stateLock.unlock()
            }

        case "session-ended":
            if let sessionId = msg["sessionId"] as? String {
                stateLock.lock()
                activeSessionIds.remove(sessionId)
                stateLock.unlock()
            }

        default:
            break
        }
    }

    private func sendJSON(_ object: [String: Any]) {
        guard let task = webSocketTask,
              let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
    }
}
