import UIKit

/// Whether the app's screen is open or about to be, known before the app's script runs.
///
/// CDXC:RemoteMachines 2026-12-31 WHY:
/// iOS can still call the app `background` while its first scene connects, and React Native keeps what it was told as it
/// began. The early dial (src/remote/earlyConnect.ts) would take that for a start in the background, for a notification,
/// and begin only once the whole script had loaded. Such a start connects no scene, so it stays nil there.
/// SEE-ALSO: android/.../GhostexFront.kt.
enum GhostexFront {
    private static let lock = NSLock()
    /// The app's scenes in front and when each came there.
    private static var scenes: [ObjectIdentifier: Date] = [:]

    /// Before the app has finished launching, so that no scene connects before it.
    static func watch() {
        on(UIScene.willConnectNotification) { scene in
            opened(scene)
            // iOS may also connect one that stays in the background.
            DispatchQueue.main.async {
                if scene.activationState == .background { closed(scene) }
            }
        }
        on(UIScene.willEnterForegroundNotification, opened)
        on(UIScene.didEnterBackgroundNotification, closed)
        on(UIScene.didDisconnectNotification, closed)
    }

    /// When the app's screen came to the front; nil when none is there.
    static func since() -> Date? {
        lock.lock()
        defer { lock.unlock() }
        return scenes.values.min()
    }

    private static func on(_ name: Notification.Name, _ act: @escaping (UIScene) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { notification in
            if let scene = notification.object as? UIScene { act(scene) }
        }
    }

    private static func opened(_ scene: UIScene) {
        lock.lock()
        defer { lock.unlock() }
        if scenes[ObjectIdentifier(scene)] == nil { scenes[ObjectIdentifier(scene)] = Date() }
    }

    private static func closed(_ scene: UIScene) {
        lock.lock()
        defer { lock.unlock() }
        scenes[ObjectIdentifier(scene)] = nil
    }
}
