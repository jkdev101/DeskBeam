import Foundation

enum DeskBeamConstants {
    static let appGroupId = "group.com.deskbeam.ipad"
    static let broadcastExtensionBundleId = "com.deskbeam.ipad.broadcast"
    static let defaultServerURL = "ws://192.168.1.100:8787"
}

enum QualityProfile: String, CaseIterable, Identifiable {
    case speed
    case balanced
    case hd

    var id: String { rawValue }

    var label: String {
        switch self {
        case .speed: return "Speed"
        case .balanced: return "Balanced"
        case .hd: return "HD"
        }
    }
}

enum TouchInputMode: String, CaseIterable, Identifiable {
    case direct
    case trackpad

    var id: String { rawValue }

    var label: String {
        switch self {
        case .direct: return "Direct Touch"
        case .trackpad: return "Trackpad"
        }
    }
}

struct SavedDeskPeer: Codable, Identifiable, Equatable {
    var id: String { deskId }
    let deskId: String
    var deviceName: String
    var platform: String
    var isFavorite: Bool
    var lastConnected: Date
}

struct ActiveRemoteSession: Identifiable, Equatable {
    var id: String { sessionId }
    let sessionId: String
    let targetId: String
    let targetName: String
    let targetPlatform: String
    let remoteControlAllowed: Bool
    let clipboardAllowed: Bool
}

struct IncomingSessionRequest: Identifiable, Equatable {
    var id: String { sessionId }
    let sessionId: String
    let callerId: String
    let callerName: String
    let callerPlatform: String
}

enum RelayPacket {
    /// Builds `[1 byte version=1][36 bytes ASCII UUID][JPEG bytes]`
    static func encode(sessionId: String, payload: Data) -> Data? {
        guard let sidData = sessionId.data(using: .ascii), sidData.count == 36 else {
            return nil
        }
        var data = Data(capacity: 37 + payload.count)
        data.append(1)
        data.append(sidData)
        data.append(payload)
        return data
    }

    static func decode(_ data: Data) -> (sessionId: String, payload: Data)? {
        guard data.count > 37, data.first == 1 else { return nil }
        let sidSlice = data.subdata(in: 1..<37)
        guard let sessionId = String(data: sidSlice, encoding: .ascii) else { return nil }
        let payload = data.subdata(in: 37..<data.count)
        return (sessionId, payload)
    }
}

final class SharedSettingsStore {
    static let shared = SharedSettingsStore()
    private let defaults: UserDefaults

    private init() {
        self.defaults = UserDefaults(suiteName: DeskBeamConstants.appGroupId) ?? .standard
    }

    var serverURL: String {
        get { defaults.string(forKey: "serverURL") ?? DeskBeamConstants.defaultServerURL }
        set { defaults.set(newValue, forKey: "serverURL") }
    }

    var myDeskId: String {
        get { defaults.string(forKey: "myDeskId") ?? "" }
        set { defaults.set(newValue, forKey: "myDeskId") }
    }

    var deviceSecret: String {
        get {
            if let existing = defaults.string(forKey: "deviceSecret"), !existing.isEmpty {
                return existing
            }
            let generated = UUID().uuidString + UUID().uuidString
            defaults.set(generated, forKey: "deviceSecret")
            return generated
        }
    }

    var broadcastPassword: String {
        get { defaults.string(forKey: "broadcastPassword") ?? "" }
        set { defaults.set(newValue, forKey: "broadcastPassword") }
    }

    var broadcastDeskId: String {
        get { defaults.string(forKey: "broadcastDeskId") ?? "" }
        set { defaults.set(newValue, forKey: "broadcastDeskId") }
    }

    var isBroadcasting: Bool {
        get { defaults.bool(forKey: "isBroadcasting") }
        set { defaults.set(newValue, forKey: "isBroadcasting") }
    }
}

func formatDeskId(_ raw: String) -> String {
    let digits = raw.filter(\.isNumber)
    guard digits.count == 9 else { return digits.isEmpty ? "--- --- ---" : digits }
    let a = digits.prefix(3)
    let b = digits.dropFirst(3).prefix(3)
    let c = digits.dropFirst(6)
    return "\(a) \(b) \(c)"
}
