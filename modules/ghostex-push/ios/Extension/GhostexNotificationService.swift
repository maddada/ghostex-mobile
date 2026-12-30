import Foundation
import UserNotifications

/// The notification service extension: iOS runs it for an alert marked `mutable-content` before it shows the alert.
/// It replaces the generic clear title and body (the relay's fixed words) with the real ones decrypted from the
/// alert's `envelope`. On any failure (no envelope, no key, a damaged or foreign envelope) and when iOS's time for it
/// runs out, iOS shows the alert as it came, with the generic text. It changes nothing else: the routing `data` and
/// the thread stay as they came, so a tap opens the session whether or not this ran.
final class GhostexNotificationService: UNNotificationServiceExtension {
  /// The pairing key the computer named by `machineId` shares with this phone; replaced in tests.
  var pairingKey: (String) throws -> Data = GhostexPairingKeys().key(for:)
  /// Where the decryption runs, off the thread iOS calls the extension on.
  var workQueue = DispatchQueue(label: "io.ghostex.notification-service", qos: .userInitiated)
  /// Runs on the expiry thread after it claimed the delivery and before it delivers; a test holds it there to show
  /// that a decryption finishing meanwhile cannot deliver any more.
  var afterExpiryRead: () -> Void = {}

  private let lock = NSLock()
  private var deliver: ((UNNotificationContent) -> Void)?
  private var original: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    lock.lock()
    deliver = contentHandler
    original = request.content
    lock.unlock()
    let content = request.content
    let pairingKey = pairingKey
    workQueue.async { [weak self] in
      let replaced = Self.decrypted(content, pairingKey: pairingKey)
      self?.finish(with: replaced ?? content)
    }
  }

  /// iOS's time is up (iOS calls this on a thread of its own): the alert shows as it came, unless the real text was
  /// delivered already. The handler and the original content are claimed together, so a decryption that finishes
  /// from here on finds nothing to deliver.
  override func serviceExtensionTimeWillExpire() {
    let (handler, content) = claim()
    afterExpiryRead()
    if let handler, let content { handler(content) }
  }

  /// Delivers once; a second delivery (the decryption finishing after the time ran out) is dropped.
  private func finish(with content: UNNotificationContent) {
    let (handler, _) = claim()
    handler?(content)
  }

  /// Takes the handler and the original content out in one step; whoever takes them first delivers.
  private func claim() -> (((UNNotificationContent) -> Void)?, UNNotificationContent?) {
    lock.lock()
    defer {
      deliver = nil
      original = nil
      lock.unlock()
    }
    return (deliver, original)
  }

  /// The content with the decrypted title and body, or nil when anything is missing or fails.
  static func decrypted(_ content: UNNotificationContent, pairingKey: (String) throws -> Data) -> UNNotificationContent? {
    guard
      let data = content.userInfo["data"] as? [AnyHashable: Any],
      let machineId = data["machineId"] as? String
    else { return nil }
    let alert: GhostexAlertEnvelope.Alert
    do {
      alert = try GhostexAlertEnvelope.open(content.userInfo["envelope"], key: try pairingKey(machineId))
    } catch {
      // The generic text stays; the reason is not logged, as nothing about the alert's content may be.
      return nil
    }
    guard let replaced = content.mutableCopy() as? UNMutableNotificationContent else { return nil }
    replaced.title = alert.title
    replaced.body = alert.body
    return replaced
  }
}
