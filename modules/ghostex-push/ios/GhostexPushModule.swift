import ExpoModulesCore
import UIKit
import UserNotifications

/// JavaScript's door to the app's notifications through Apple's push service (`src/GhostexPush.ts`); the state and
/// the delegate live in `GhostexPushCentre`. No notification categories or actions here.
///
/// Each instance is one JavaScript context. What it took and did not answer (a push in front, a background push) is
/// answered when it goes away or a reload attaches a newer instance, and a replaced instance no longer counts
/// (`GhostexPushLedger`).
public final class GhostexPushModule: Module {
  /// The keychain's reads and writes, one after the other: a deletion asked for after a read runs after it, so a key
  /// that read makes does not outlive it.
  static let keyQueue = DispatchQueue(label: "io.ghostex.push-keys", qos: .userInitiated)

  private var ledger: GhostexPushLedger { GhostexPushCentre.shared.ledger }

  public func definition() -> ModuleDefinition {
    Name("GhostexPush")

    Events(GhostexPushEvents.all)

    // Expo keeps these closures with the module's definition, beyond the module when something else holds them; they
    // hold the module weakly, and one that outlived it does nothing or answers empty.
    OnCreate { [weak self] in
      guard let self else { return }
      self.ledger.attach(self)
    }

    OnDestroy { [weak self] in
      guard let self else { return }
      self.ledger.detach(self)
    }

    // Which events have a JavaScript listener: an event without one is kept (taps, background pushes, the device
    // token), answered natively (a push in front shows as it came) or dropped (a failed registration: the app gives
    // up waiting for the token by itself).
    OnStartObserving(GhostexPushEvents.deviceToken, observer(GhostexPushEvents.deviceToken, true))
    OnStopObserving(GhostexPushEvents.deviceToken, observer(GhostexPushEvents.deviceToken, false))
    OnStartObserving(GhostexPushEvents.registrationFailed, observer(GhostexPushEvents.registrationFailed, true))
    OnStopObserving(GhostexPushEvents.registrationFailed, observer(GhostexPushEvents.registrationFailed, false))
    OnStartObserving(GhostexPushEvents.tap, observer(GhostexPushEvents.tap, true))
    OnStopObserving(GhostexPushEvents.tap, observer(GhostexPushEvents.tap, false))
    OnStartObserving(GhostexPushEvents.foregroundPush, observer(GhostexPushEvents.foregroundPush, true))
    OnStopObserving(GhostexPushEvents.foregroundPush, observer(GhostexPushEvents.foregroundPush, false))
    OnStartObserving(GhostexPushEvents.backgroundPush, observer(GhostexPushEvents.backgroundPush, true))
    OnStopObserving(GhostexPushEvents.backgroundPush, observer(GhostexPushEvents.backgroundPush, false))

    /// "granted" (also provisional and ephemeral), "denied" or "undetermined", without asking.
    AsyncFunction("permissionState") { () async -> String in
      GhostexPushPermission.state(await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
    }

    /// Shows the system prompt when nobody answered yet, then returns the state.
    AsyncFunction("requestPermission") { () async throws -> String in
      do {
        // `providesAppNotificationSettings` keeps the app's own entry in iOS's notification settings.
        _ = try await UNUserNotificationCenter.current().requestAuthorization(
          options: [.alert, .sound, .providesAppNotificationSettings]
        )
      } catch {
        throw PushPermissionException()
      }
      return GhostexPushPermission.state(await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
    }

    /// Asks iOS for the device token; it arrives as `onDeviceToken` (or `onRegistrationFailed`) and stays readable
    /// through `deviceToken`.
    AsyncFunction("registerForRemoteNotifications") {
      UIApplication.shared.registerForRemoteNotifications()
    }.runOnQueue(.main)

    /// The latest device token, hex, or null before iOS issued one.
    Function("deviceToken") { () -> String? in
      GhostexPushCentre.shared.deviceToken
    }

    /// Whether iOS shows the app's own entry in its notification settings; null without full authorization.
    AsyncFunction("providesAppNotificationSettings") { () async -> Bool? in
      let settings = await UNUserNotificationCenter.current().notificationSettings()
      return settings.authorizationStatus == .authorized ? settings.providesAppNotificationSettings : nil
    }

    /// The key the phone shares with the computer `machineId`, in standard base64; made and saved when there is none.
    /// Null when it cannot be saved or read now: the registration then goes out without one, and the computer's
    /// notifications come with the relay's fixed words until a later registration carries the key.
    AsyncFunction("pairingKey") { (machineId: String) -> String? in
      do {
        return try GhostexPairingKeys().ensureKey(for: machineId).base64EncodedString()
      } catch {
        return nil
      }
    }.runOnQueue(Self.keyQueue)

    /// Whether there is a key shared with the computer `machineId`, also one that cannot be read now; makes none.
    AsyncFunction("hasPairingKey") { (machineId: String) -> Bool in
      GhostexPairingKeys().hasKey(for: machineId)
    }.runOnQueue(Self.keyQueue)

    /// Deletes the key shared with the computer `machineId`.
    AsyncFunction("forgetPairingKey") { (machineId: String) throws in
      do {
        try GhostexPairingKeys().forgetKey(for: machineId)
      } catch {
        throw PushKeyNotDeletedException()
      }
    }.runOnQueue(Self.keyQueue)

    /// Posts a local notification, now or after `delaySeconds`.
    AsyncFunction("post") { (request: PushPostRequest) async throws in
      let content = UNMutableNotificationContent()
      content.title = request.title
      content.body = request.body
      if let sound = request.sound {
        content.sound = sound == "default" ? .default : UNNotificationSound(named: UNNotificationSoundName(sound))
      }
      if let threadId = request.threadId { content.threadIdentifier = threadId }
      content.userInfo = ["data": request.data]
      let trigger = request.delaySeconds.map { UNTimeIntervalNotificationTrigger(timeInterval: $0, repeats: false) }
      do {
        try await UNUserNotificationCenter.current().add(
          UNNotificationRequest(identifier: request.identifier, content: content, trigger: trigger)
        )
      } catch {
        throw PushNotPostedException()
      }
    }

    /// The taps that came before the app listened (the tap that launched it), each once; empty for a context a
    /// reload has replaced.
    Function("takePendingTaps") { [weak self] () -> [[String: Any]] in
      guard let self else { return [] }
      return self.ledger.takePendingTaps(by: self)
    }

    /// The app's answer to `onForegroundPush`: true when it takes the push (iOS shows nothing of it).
    Function("answerForegroundPush") { [weak self] (id: String, taken: Bool) in
      guard let self else { return }
      self.ledger.answerForeground(id: id, taken: taken, by: self)
    }

    /// The background pushes no JavaScript context took yet, now this one's to answer.
    Function("pendingBackgroundPushes") { [weak self] () -> [[String: Any]] in
      guard let self else { return [] }
      return self.ledger.takePendingBackground(by: self)
    }

    /// The app's answer to `onBackgroundPush`: "newData", "noData" or "failed".
    Function("completeBackgroundPush") { [weak self] (id: String, result: String) in
      guard let self else { return }
      self.ledger.completeBackground(id: id, result: GhostexFetchResult(rawValue: result) ?? .failed, by: self)
    }
  }

  /// Records whether `event` has a JavaScript listener in this context, and hands a new one what came before it
  /// counted; holds the module weakly.
  private func observer(_ event: String, _ on: Bool) -> () -> Void {
    { [weak self] in
      guard let self else { return }
      for payload in self.ledger.setObserved(event, on, by: self) { self.sendEvent(event, payload) }
    }
  }
}

/// A local notification as `src/notifications/notify.ts` builds it.
struct PushPostRequest: Record {
  @Field var identifier: String = ""
  @Field var title: String = ""
  @Field var body: String = ""
  /// A sound file in the app's bundle, or `default` for the system's; none when null.
  @Field var sound: String?
  @Field var threadId: String?
  @Field var delaySeconds: Double?
  /// The routing identifiers a tap needs; never shown.
  @Field var data: [String: Any] = [:]
}

final class PushPermissionException: Exception, @unchecked Sendable {
  override var code: String { "E_PUSH_PERMISSION" }
  override var reason: String { "iOS did not answer the notification permission request" }
}

final class PushNotPostedException: Exception, @unchecked Sendable {
  override var code: String { "E_PUSH_NOT_POSTED" }
  override var reason: String { "iOS did not take the notification" }
}

final class PushKeyNotDeletedException: Exception, @unchecked Sendable {
  override var code: String { "E_PUSH_KEY_NOT_DELETED" }
  override var reason: String { "iOS did not delete the key" }
}
