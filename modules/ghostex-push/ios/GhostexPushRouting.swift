import Foundation
import UserNotifications

/// What a notification carries for its tap, read the same way for the app's own notifications and for pushes.
enum GhostexPushRouting {
  /// The routing identifiers under `data`: the app's own notifications carry them there, and so does a relay push,
  /// in the clear next to its encrypted text. The notification service extension changes only the title and body,
  /// so a tap routes whether or not it ran.
  ///
  /// A notification that came before this version of the app was first opened carries them elsewhere: a push under
  /// `body`, one the app posted itself at the top level. Its tap opens its session too.
  static func routingData(_ userInfo: [AnyHashable: Any]) -> [String: Any]? {
    if let data = (userInfo["data"] ?? userInfo["body"]) as? [AnyHashable: Any] {
      let routing = jsonObject(data)
      return routing.isEmpty ? nil : routing
    }
    guard userInfo["machineId"] is String, userInfo["sessionId"] is String else { return nil }
    return jsonObject(userInfo)
  }

  /// A push handed to the app in the background: what iOS delivered, its routing identifiers under `data`, and the
  /// app's state then (`appState`), which has often changed by the time JavaScript runs.
  static func backgroundPayload(_ userInfo: [AnyHashable: Any], appState: String) -> [String: Any] {
    var payload = jsonObject(userInfo)
    payload["data"] = routingData(userInfo)
    payload["appState"] = appState
    return payload
  }

  /// The JSON-representable part of a dictionary with string keys: what can cross to JavaScript.
  static func jsonObject(_ dictionary: [AnyHashable: Any]) -> [String: Any] {
    var result: [String: Any] = [:]
    for (key, value) in dictionary {
      guard let key = key as? String, JSONSerialization.isValidJSONObject(["value": value]) else { continue }
      result[key] = value
    }
    return result
  }

  /// In front: the app's own notification shows as a banner and in the list, with its sound when it has one; a push
  /// the app took shows nothing; a push it did not take shows as it came.
  static func presentationOptions(remote: Bool, taken: Bool) -> UNNotificationPresentationOptions {
    if remote && taken { return [] }
    return [.banner, .list, .sound]
  }
}
