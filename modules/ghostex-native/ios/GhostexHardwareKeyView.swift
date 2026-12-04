import ExpoModulesCore
import UIKit

/// Catches hardware keyboard Return and Cmd+Return in the chat box without changing the on-screen
/// keyboard (Q5440).
///
/// UIKit dispatches `UIKeyCommand` only for physical/Bluetooth hardware keyboards, never for the
/// software keyboard. With `wantsPriorityOverSystemBehavior = true` (iOS 15+, pod target 16.4+),
/// unmodified Return is intercepted before `UITextView` inserts a newline while `enterSends` is
/// true, leaving Shift+Return to insert a newline as usual. While `enterSends` is false, only
/// Cmd+Return is registered, so plain Return and Shift+Return both insert a newline. Active IME
/// composition (`markedTextRange != nil`) is left untouched.
final class GhostexHardwareKeyView: ExpoView {
    let onHardwareSend = EventDispatcher()

    var enterSends: Bool = true {
        didSet {
            guard enterSends != oldValue else { return }
            UIMenuSystem.main.setNeedsRebuild()
        }
    }

    private lazy var plainReturnCommand: UIKeyCommand = {
        let command = UIKeyCommand(
            title: "",
            action: #selector(handleHardwareSend),
            input: "\r",
            modifierFlags: []
        )
        command.wantsPriorityOverSystemBehavior = true
        return command
    }()

    private lazy var commandReturnCommand: UIKeyCommand = {
        let command = UIKeyCommand(
            title: "",
            action: #selector(handleHardwareSend),
            input: "\r",
            modifierFlags: .command
        )
        command.wantsPriorityOverSystemBehavior = true
        return command
    }()

    override var keyCommands: [UIKeyCommand]? {
        enterSends ? [plainReturnCommand, commandReturnCommand] : [commandReturnCommand]
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(handleHardwareSend) {
            guard let focused = Self.findFocusedTextInput(in: self) else { return false }
            return focused.markedTextRange == nil
        }
        return super.canPerformAction(action, withSender: sender)
    }

    @objc private func handleHardwareSend() {
        onHardwareSend([:])
    }

    private static func findFocusedTextInput(in root: UIView) -> UITextInput? {
        if root.isFirstResponder, let input = root as? UITextInput {
            return input
        }
        for subview in root.subviews {
            if let found = findFocusedTextInput(in: subview) {
                return found
            }
        }
        return nil
    }
}
