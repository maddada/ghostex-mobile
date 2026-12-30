import ExpoModulesCore
import GhostexNotificationSettings
import UIKit
import UserNotifications

/// The app's side of notifications through Apple's push service: the device token, local notifications,
/// the presentation of a notification while the app is in front, taps (also the one that launched the
/// app), pushes iOS hands to the app in the background, and the link from iOS's notification settings.
///
/// It is the notification centre's one delegate, set at launch: iOS hands the tap that launched the app to the
/// delegate it finds when the launch callback returns.
///
/// Every callback reaches the JavaScript side through `GhostexPushModule`; what waits for it, and what happens to that
/// when a JavaScript context goes away (a reload), is `GhostexPushLedger`'s.
final class GhostexPushCentre: @unchecked Sendable {
  static let shared = GhostexPushCentre()

  private let lock = NSLock()
  private let delegate = GhostexNotificationDelegate()
  /// How long a push in front waits for the app's answer (then iOS shows it as it came), and how long a background
  /// push waits for its outcome (iOS ends a background run after about 30 seconds; the app's handler gives up at 25).
  let ledger = GhostexPushLedger(foregroundSeconds: 3, backgroundSeconds: 28) { seconds, deadline in
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: deadline)
  }
  /// The latest device token iOS issued, hex; nil until one came.
  private var token: String?

  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }

  var deviceToken: String? { locked { token } }

  /// Becomes the notification centre's delegate; at launch, on the main thread.
  func adoptNotificationCentre() {
    UNUserNotificationCenter.current().delegate = delegate
  }

  private func module(_ context: AnyObject?) -> GhostexPushModule? {
    context as? GhostexPushModule
  }

  // MARK: Device token

  func didRegister(deviceToken data: Data) {
    let hex = data.map { String(format: "%02x", $0) }.joined()
    locked { token = hex }
    let issued: [String: Any] = ["token": hex]
    module(ledger.latest(issued, event: GhostexPushEvents.deviceToken))?.sendEvent(GhostexPushEvents.deviceToken, issued)
  }

  func didFailToRegister() {
    // iOS's own error text stays out of the app: it can name the network or the device.
    module(ledger.listener(for: GhostexPushEvents.registrationFailed))?
      .sendEvent(GhostexPushEvents.registrationFailed, [:])
  }

  // MARK: Taps

  /// A tap on a notification (not on one of its actions): its routing data goes to the app, or waits for it.
  func didTap(identifier: String, userInfo: [AnyHashable: Any]) {
    let tap: [String: Any] = ["identifier": identifier, "data": GhostexPushRouting.routingData(userInfo) ?? NSNull()]
    module(ledger.tap(tap, event: GhostexPushEvents.tap))?.sendEvent(GhostexPushEvents.tap, tap)
  }

  // MARK: In front

  /// What iOS shows of a notification while the app is in front. A notification the app posted itself shows: the app
  /// decided to post it. A push goes to the app, which takes it (nothing shows) or leaves it to iOS; without an
  /// answer in time, or without a listener, it shows as it came.
  func presentation(for notification: UNNotification, answer: @escaping (UNNotificationPresentationOptions) -> Void) {
    let remote = notification.request.trigger is UNPushNotificationTrigger
    let present = { (taken: Bool) in answer(GhostexPushRouting.presentationOptions(remote: remote, taken: taken)) }
    guard remote, let asked = ledger.askForeground(event: GhostexPushEvents.foregroundPush, answer: present) else {
      present(false)
      return
    }
    let content = notification.request.content
    module(asked.context)?.sendEvent(GhostexPushEvents.foregroundPush, [
      "id": asked.id,
      "data": GhostexPushRouting.routingData(content.userInfo) ?? NSNull(),
      "sound": content.sound != nil,
    ])
  }

  // MARK: Background

  /// A push with content-available: the app takes it now or when its JavaScript is up (a launch in the background);
  /// without an outcome in time, iOS hears that the run failed. On the main thread.
  func backgroundPush(
    userInfo: [AnyHashable: Any],
    appState: UIApplication.State,
    complete: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    let pushed = ledger.backgroundPush(
      GhostexPushRouting.backgroundPayload(userInfo, appState: Self.name(appState)),
      event: GhostexPushEvents.backgroundPush
    ) { result in complete(Self.fetchResult(result)) }
    module(pushed.context)?.sendEvent(GhostexPushEvents.backgroundPush, pushed.payload)
  }

  /// The app's state as React Native's `AppState` names it.
  private static func name(_ state: UIApplication.State) -> String {
    switch state {
    case .active: return "active"
    case .background: return "background"
    case .inactive: return "inactive"
    @unknown default: return "inactive"
    }
  }

  private static func fetchResult(_ result: GhostexFetchResult) -> UIBackgroundFetchResult {
    switch result {
    case .newData: return .newData
    case .noData: return .noData
    case .failed: return .failed
    }
  }
}

/// The names of the events the module sends; declared in `GhostexPushModule`'s `Events` and typed in
/// `src/GhostexPush.ts`.
enum GhostexPushEvents {
  static let deviceToken = "onDeviceToken"
  static let registrationFailed = "onRegistrationFailed"
  static let tap = "onTap"
  static let foregroundPush = "onForegroundPush"
  static let backgroundPush = "onBackgroundPush"
  static let all = [deviceToken, registrationFailed, tap, foregroundPush, backgroundPush]
}

/// The notification centre's delegate, set only by `adoptNotificationCentre`.
final class GhostexNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    GhostexPushCentre.shared.presentation(for: notification, answer: completionHandler)
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
      let request = response.notification.request
      GhostexPushCentre.shared.didTap(identifier: request.identifier, userInfo: request.content.userInfo)
    }
    completionHandler()
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, openSettingsFor notification: UNNotification?) {
    GhostexNotificationSettingsBridge.shared.noteOpenSettings()
  }
}

/// The app delegate's push callbacks, forwarded by Expo; a subscriber of its own beside the crash reports' one.
public class GhostexPushAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    GhostexPushCentre.shared.adoptNotificationCentre()
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    GhostexPushCentre.shared.didRegister(deviceToken: deviceToken)
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    GhostexPushCentre.shared.didFailToRegister()
  }

  public func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    GhostexPushCentre.shared.backgroundPush(
      userInfo: userInfo,
      appState: application.applicationState,
      complete: completionHandler
    )
  }
}
