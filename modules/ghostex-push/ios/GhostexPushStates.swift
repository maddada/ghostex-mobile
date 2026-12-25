import UserNotifications

/// The notification permission as the app's JavaScript contract names it.
enum GhostexPushPermission {
  /// "granted" also for provisional and ephemeral authorization: iOS delivers the app's notifications then.
  static func state(_ status: UNAuthorizationStatus) -> String {
    switch status {
    case .authorized, .provisional, .ephemeral: return "granted"
    case .denied: return "denied"
    case .notDetermined: return "undetermined"
    @unknown default: return "undetermined"
    }
  }
}
