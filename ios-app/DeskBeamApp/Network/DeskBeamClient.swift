import Combine
import Foundation
import UIKit

@MainActor
final class DeskBeamClient: ObservableObject {
    @Published var isConnected = false
    @Published var myDeskId: String = SharedSettingsStore.shared.myDeskId
    @Published var broadcastDeskId: String = SharedSettingsStore.shared.broadcastDeskId
    @Published var isBroadcasting: Bool = SharedSettingsStore.shared.isBroadcasting
    @Published var statusMessage: String?
    @Published var activeSession: ActiveRemoteSession?
    @Published var incomingRequest: IncomingSessionRequest?
    @Published var currentFrame: UIImage?
    @Published var fps: Int = 0
    @Published var touchMode: TouchInputMode = .direct
    @Published var qualityProfile: QualityProfile = .hd
    @Published var savedPeers: [SavedDeskPeer] = []

    @Published var serverURL: String = SharedSettingsStore.shared.serverURL {
        didSet { SharedSettingsStore.shared.serverURL = serverURL }
    }

    @Published var broadcastPassword: String = SharedSettingsStore.shared.broadcastPassword {
        didSet { SharedSettingsStore.shared.broadcastPassword = broadcastPassword }
    }

    private var webSocketTask: URLSessionWebSocketTask?
    private let urlSession = URLSession(configuration: .default)
    private let decodeQueue = DispatchQueue(label: "com.deskbeam.frame.decode", qos: .userInteractive)
    private let savedPeersKey = "deskbeam_saved_peers_v1"

    private var frameCounter = 0
    private var lastFpsTimestamp = Date()
    private var refreshTimer: Timer?

    init() {
        loadSavedPeers()
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.broadcastDeskId = SharedSettingsStore.shared.broadcastDeskId
                self.isBroadcasting = SharedSettingsStore.shared.isBroadcasting
            }
        }
    }

    func connectIfNeeded() {
        if webSocketTask == nil {
            reconnect()
        }
    }

    func reconnect() {
        disconnectSocket()
        guard let url = URL(string: serverURL.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            statusMessage = "Invalid relay server URL."
            return
        }

        let task = urlSession.webSocketTask(with: url)
        webSocketTask = task
        task.resume()
        receiveNextMessage(on: task)
        sendRegister()
    }

    private func disconnectSocket() {
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        isConnected = false
    }

    private func sendRegister() {
        let payload: [String: Any] = [
            "type": "register",
            "deskId": myDeskId,
            "deviceSecret": SharedSettingsStore.shared.deviceSecret,
            "deviceName": UIDevice.current.name,
            "platform": "ipados",
            "capabilities": [
                "viewScreen": false,
                "remoteControl": false,
                "clipboard": true,
            ],
        ]
        sendJSON(payload)
    }

    func connect(to rawTargetId: String, username: String = "", password: String) {
        let digits = rawTargetId.filter(\.isNumber)
        guard digits.count == 9 else {
            statusMessage = "Enter a valid 9-digit Desk ID."
            return
        }
        statusMessage = "Connecting to \(formatDeskId(digits))…"
        var payload: [String: Any] = [
            "type": "connect-request",
            "targetId": digits,
            "permissions": [
                "remoteControl": true,
                "clipboard": true,
            ],
        ]
        let cleanUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cleanUser.isEmpty {
            payload["username"] = cleanUser
        }
        if !password.isEmpty {
            payload["password"] = password
        }
        sendJSON(payload)
    }

    func respondToIncoming(accepted: Bool) {
        guard let req = incomingRequest else { return }
        sendJSON([
            "type": "session-response",
            "sessionId": req.sessionId,
            "accepted": accepted,
            "permissions": [
                "remoteControl": false,
                "clipboard": true,
            ],
        ])
        incomingRequest = nil
    }

    func endActiveSession() {
        if let session = activeSession {
            sendJSON([
                "type": "end-session",
                "sessionId": session.sessionId,
            ])
        }
        activeSession = nil
        currentFrame = nil
        fps = 0
    }

    func setQualityProfile(_ profile: QualityProfile) {
        qualityProfile = profile
        guard let session = activeSession else { return }
        sendJSON([
            "type": "quality",
            "sessionId": session.sessionId,
            "profile": profile.rawValue,
        ])
    }

    func sendClipboardText(_ text: String) {
        guard let session = activeSession, session.clipboardAllowed else { return }
        sendJSON([
            "type": "clipboard",
            "sessionId": session.sessionId,
            "text": text,
        ])
    }

    func sendInputEvent(_ event: [String: Any]) {
        guard let session = activeSession else { return }
        if !session.remoteControlAllowed {
            if let x = event["x"] as? Double, let y = event["y"] as? Double {
                sendJSON([
                    "type": "laser-pointer",
                    "sessionId": session.sessionId,
                    "x": x,
                    "y": y,
                ])
            }
            return
        }

        sendJSON([
            "type": "input",
            "sessionId": session.sessionId,
            "event": event,
        ])
    }

    func toggleFavorite(deskId: String) {
        guard let idx = savedPeers.firstIndex(where: { $0.deskId == deskId }) else { return }
        savedPeers[idx].isFavorite.toggle()
        persistSavedPeers()
    }

    func clearSavedPeers() {
        savedPeers.removeAll(where: { !$0.isFavorite })
        persistSavedPeers()
    }

    private func receiveNextMessage(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self, self.webSocketTask === task else { return }
                switch result {
                case .success(let message):
                    switch message {
                    case .string(let text):
                        self.handleJSONText(text)
                    case .data(let data):
                        self.handleBinaryData(data)
                    @unknown default:
                        break
                    }
                    self.receiveNextMessage(on: task)

                case .failure(let error):
                    self.isConnected = false
                    self.statusMessage = "Disconnected: \(error.localizedDescription)"
                    self.webSocketTask = nil
                    try? await Task.sleep(nanoseconds: 2_500_000_000)
                    if self.webSocketTask == nil {
                        self.reconnect()
                    }
                }
            }
        }
    }

    private func handleJSONText(_ text: String) {
        guard let data = text.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }

        switch type {
        case "registered":
            if let id = msg["deskId"] as? String {
                myDeskId = id
                SharedSettingsStore.shared.myDeskId = id
            }
            isConnected = true
            statusMessage = nil

        case "connect-pending":
            let name = msg["targetName"] as? String ?? "Remote Device"
            statusMessage = "Waiting for \(name) to accept…"

        case "connect-rejected":
            let reason = msg["reason"] as? String ?? "rejected"
            statusMessage = "Connection failed (\(reason))."

        case "session-accepted":
            guard let sessionId = msg["sessionId"] as? String,
                  let targetId = msg["targetId"] as? String else { return }
            let targetName = msg["targetName"] as? String ?? targetId
            let targetPlatform = msg["targetPlatform"] as? String ?? "unknown"
            let perms = msg["permissions"] as? [String: Any] ?? [:]
            let session = ActiveRemoteSession(
                sessionId: sessionId,
                targetId: targetId,
                targetName: targetName,
                targetPlatform: targetPlatform,
                remoteControlAllowed: perms["remoteControl"] as? Bool ?? false,
                clipboardAllowed: perms["clipboard"] as? Bool ?? true
            )
            activeSession = session
            statusMessage = nil
            recordSavedPeer(deskId: targetId, deviceName: targetName, platform: targetPlatform)
            setQualityProfile(qualityProfile)

        case "session-started":
            // We are the target (someone connected to us) — enter view-only session
            guard let sessionId = msg["sessionId"] as? String,
                  let callerId = msg["callerId"] as? String else { return }
            let callerName = msg["callerName"] as? String ?? callerId
            let callerPlatform = msg["callerPlatform"] as? String ?? "unknown"
            let perms = msg["permissions"] as? [String: Any] ?? [:]
            let session = ActiveRemoteSession(
                sessionId: sessionId,
                targetId: callerId,
                targetName: callerName,
                targetPlatform: callerPlatform,
                remoteControlAllowed: perms["remoteControl"] as? Bool ?? false,
                clipboardAllowed: perms["clipboard"] as? Bool ?? true
            )
            activeSession = session
            statusMessage = nil
            incomingRequest = nil

        case "incoming-session":
            guard let sessionId = msg["sessionId"] as? String,
                  let callerId = msg["callerId"] as? String else { return }
            incomingRequest = IncomingSessionRequest(
                sessionId: sessionId,
                callerId: callerId,
                callerName: msg["callerName"] as? String ?? callerId,
                callerPlatform: msg["callerPlatform"] as? String ?? "unknown"
            )

        case "session-ended":
            let reason = msg["reason"] as? String ?? "closed"
            activeSession = nil
            currentFrame = nil
            statusMessage = "Session ended (\(reason))."

        case "clipboard":
            if let text = msg["text"] as? String {
                UIPasteboard.general.string = text
            }

        case "error":
            statusMessage = msg["message"] as? String ?? "Server error"

        default:
            break
        }
    }

    private func handleBinaryData(_ data: Data) {
        guard let decoded = RelayPacket.decode(data),
              decoded.sessionId == activeSession?.sessionId else { return }
        let jpegData = decoded.payload
        decodeQueue.async { [weak self] in
            guard let image = UIImage(data: jpegData) else { return }
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.currentFrame = image
                self.frameCounter += 1
                let now = Date()
                if now.timeIntervalSince(self.lastFpsTimestamp) >= 1.0 {
                    self.fps = self.frameCounter
                    self.frameCounter = 0
                    self.lastFpsTimestamp = now
                }
            }
        }
    }

    private func sendJSON(_ object: [String: Any]) {
        guard let task = webSocketTask,
              let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
    }

    private func recordSavedPeer(deskId: String, deviceName: String, platform: String) {
        let wasFavorite = savedPeers.first(where: { $0.deskId == deskId })?.isFavorite ?? false
        savedPeers.removeAll(where: { $0.deskId == deskId })
        savedPeers.insert(
            SavedDeskPeer(
                deskId: deskId,
                deviceName: deviceName,
                platform: platform,
                isFavorite: wasFavorite,
                lastConnected: Date()
            ),
            at: 0
        )
        persistSavedPeers()
    }

    private func loadSavedPeers() {
        guard let data = UserDefaults.standard.data(forKey: savedPeersKey),
              let decoded = try? JSONDecoder().decode([SavedDeskPeer].self, from: data) else { return }
        savedPeers = decoded
    }

    private func persistSavedPeers() {
        if let data = try? JSONEncoder().encode(savedPeers) {
            UserDefaults.standard.set(data, forKey: savedPeersKey)
        }
    }
}
