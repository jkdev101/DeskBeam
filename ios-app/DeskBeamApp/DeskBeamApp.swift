import SwiftUI

@main
struct DeskBeamApp: App {
    @StateObject private var client = DeskBeamClient()

    var body: some Scene {
        WindowGroup {
            Group {
                if client.activeSession != nil {
                    RemoteSessionView(client: client)
                } else {
                    HomeView(client: client)
                }
            }
            .preferredColorScheme(.dark)
            .onAppear {
                client.connectIfNeeded()
            }
        }
    }
}
