import ReplayKit
import SwiftUI

struct SystemBroadcastPicker: UIViewRepresentable {
    var preferredExtension: String = DeskBeamConstants.broadcastExtensionBundleId

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 52, height: 52))
        picker.preferredExtension = preferredExtension
        picker.showsMicrophoneButton = false
        for subview in picker.subviews {
            if let button = subview as? UIButton {
                button.setImage(UIImage(systemName: "dot.radiowaves.left.and.right"), for: .normal)
                button.tintColor = .systemRed
            }
        }
        return picker
    }

    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {
        uiView.preferredExtension = preferredExtension
    }
}
