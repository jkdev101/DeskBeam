import SwiftUI

struct HomeView: View {
    @ObservedObject var client: DeskBeamClient
    @State private var targetIdInput = ""
    @State private var usernameInput = ""
    @State private var passwordInput = ""
    @State private var showServerSettings = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    statusHeader

                    HStack(alignment: .top, spacing: 16) {
                        connectCard
                        shareIpadCard
                    }
                    .frame(maxWidth: .infinity)

                    if let status = client.statusMessage {
                        HStack {
                            Image(systemName: "info.circle.fill")
                                .foregroundStyle(.red)
                            Text(status)
                                .font(.subheadline)
                            Spacer()
                        }
                        .padding(14)
                        .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                    }

                    recentPeersSection
                }
                .padding(24)
            }
            .background(Color(red: 0.055, green: 0.067, blue: 0.09))
            .navigationTitle("DeskBeam")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showServerSettings = true
                    } label: {
                        Label("Relay Settings", systemImage: "gearshape")
                    }
                }
            }
            .sheet(isPresented: $showServerSettings) {
                RelaySettingsSheet(client: client)
            }
            .alert(item: $client.incomingRequest) { req in
                Alert(
                    title: Text("Incoming Request"),
                    message: Text("\(req.callerName) (\(formatDeskId(req.callerId))) wants to connect."),
                    primaryButton: .default(Text("Accept")) {
                        client.respondToIncoming(accepted: true)
                    },
                    secondaryButton: .cancel(Text("Reject")) {
                        client.respondToIncoming(accepted: false)
                    }
                )
            }
        }
    }

    private var statusHeader: some View {
        HStack {
            HStack(spacing: 8) {
                Circle()
                    .fill(client.isConnected ? Color.green : Color.orange)
                    .frame(width: 10, height: 10)
                Text(client.isConnected ? "Relay Online" : "Connecting to Relay…")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Text("My Client ID: \(formatDeskId(client.myDeskId))")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
        }
    }

    private var connectCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("CONTROL REMOTE PC / MAC")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            TextField("9-digit Desk ID (e.g. 482 910 374)", text: $targetIdInput)
                .keyboardType(.numberPad)
                .textFieldStyle(.roundedBorder)
                .font(.title3.monospacedDigit())

            TextField("Username (optional, seamless after 1st approval)", text: $usernameInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)

            SecureField("Password (optional)", text: $passwordInput)
                .textFieldStyle(.roundedBorder)

            Button {
                client.connect(to: targetIdInput, username: usernameInput, password: passwordInput)
            } label: {
                Label("Connect", systemImage: "arrow.right.circle.fill")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
        }
        .padding(20)
        .background(Color(red: 0.09, green: 0.11, blue: 0.14), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08)))
    }

    private var shareIpadCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("SHARE THIS IPAD SCREEN")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if client.isBroadcasting {
                    Text("LIVE")
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.red, in: Capsule())
                }
            }

            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(formatDeskId(client.broadcastDeskId.isEmpty ? client.myDeskId : client.broadcastDeskId))
                        .font(.system(size: 26, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.red)
                    Text("View-only ReplayKit broadcast (iPadOS restricts OS-wide remote touch injection).")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                SystemBroadcastPicker()
                    .frame(width: 52, height: 52)
                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
            }

            if !client.broadcastDeskId.isEmpty {
                Button {
                    UIPasteboard.general.string = client.broadcastDeskId
                } label: {
                    Label("Copy Broadcast ID", systemImage: "doc.on.doc")
                        .font(.subheadline)
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(20)
        .background(Color(red: 0.09, green: 0.11, blue: 0.14), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08)))
    }

    private var recentPeersSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Recent & Favorite Desks")
                    .font(.headline)
                Spacer()
                if !client.savedPeers.isEmpty {
                    Button("Clear Non-Favorites") {
                        client.clearSavedPeers()
                    }
                    .font(.caption)
                }
            }

            if client.savedPeers.isEmpty {
                Text("No saved desks yet. Connect to a 9-digit Desk ID above to save it here.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 12)], spacing: 12) {
                    ForEach(client.savedPeers) { peer in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(peer.deviceName)
                                    .font(.headline)
                                    .lineLimit(1)
                                Spacer()
                                Button {
                                    client.toggleFavorite(deskId: peer.deskId)
                                } label: {
                                    Image(systemName: peer.isFavorite ? "star.fill" : "star")
                                        .foregroundStyle(peer.isFavorite ? .yellow : .secondary)
                                }
                            }
                            Text("\(formatDeskId(peer.deskId)) · \(peer.platform)")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                            Button("Connect") {
                                targetIdInput = peer.deskId
                                client.connect(to: peer.deskId, username: usernameInput, password: passwordInput)
                            }
                            .buttonStyle(.bordered)
                            .tint(.red)
                        }
                        .padding(14)
                        .background(Color(red: 0.09, green: 0.11, blue: 0.14), in: RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
        }
    }
}

struct RelaySettingsSheet: View {
    @ObservedObject var client: DeskBeamClient
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Signaling & Relay Server") {
                    TextField("ws://192.168.1.100:8787", text: $client.serverURL)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                }

                Section("iPad Broadcast Unattended Password (Optional)") {
                    SecureField("Leave empty to auto-accept while broadcasting", text: $client.broadcastPassword)
                }

                Section {
                    Button("Save & Reconnect") {
                        client.reconnect()
                        dismiss()
                    }
                }
            }
            .navigationTitle("Relay Settings")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}
