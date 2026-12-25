import ExpoModulesCore
import UIKit
import WidgetKit

/// Writes the widget snapshot for `src/notifications/widgets.ts` and asks WidgetKit to reload the widgets. The widgets
/// live in the widget extension (`Extension/`); both sides find the file through `Shared/GhostexWidgetStore.swift`.
///
/// At start it tells the answer intents (`Shared/GhostexBoardIntents.swift`, which iOS runs in this process) how to
/// read whether the device is unlocked, and registers the transport that hands each answer to the app's JavaScript
/// (`Shared/GhostexAnswerRelay.swift`): an `onAnswer` event per answer, settled by `settleAnswer`. Without them every
/// answer counts as sent from a locked phone, or as not available, and sends nothing. On destroy every answer still
/// waiting ends as not sent and the transport is taken back.
public final class GhostexWidgetsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GhostexWidgets")

    Events("onAnswer")

    let relay = GhostexAnswerRelay { [weak self] id, answer, command, since in
      await MainActor.run {
        self?.sendEvent(
          "onAnswer",
          [
            "id": id,
            "requestId": answer.requestId,
            "machineId": answer.machineId,
            "sessionId": answer.sessionId,
            "command": command,
            "decision": answer.decision.rawValue,
            "unlocked": UIApplication.shared.isProtectedDataAvailable,
            "handedOverAt": since.timeIntervalSince1970 * 1000,
          ])
      }
    }

    // A tap that starts the app is handed over before JavaScript listens; an event sent then would be lost.
    OnStartObserving("onAnswer") {
      Task { await relay.startListening() }
    }

    OnCreate {
      Task { @MainActor in
        GhostexAnswerEnvironment.isDeviceUnlocked = { UIApplication.shared.isProtectedDataAvailable }
        GhostexAnswerEnvironment.transport = relay
        // Brings the answers an earlier process left under way back, also for the Live Activity.
        _ = GhostexAnswerLog.shared
      }
    }

    OnDestroy {
      Task { @MainActor in
        if let registered = GhostexAnswerEnvironment.transport as? GhostexAnswerRelay, registered === relay {
          GhostexAnswerEnvironment.transport = nil
        }
      }
      Task { await relay.close() }
    }

    AsyncFunction("settleAnswer") { (id: String, sent: Bool, reason: String?) in
      await relay.settle(id: id, sent: sent, reason: reason)
    }

    AsyncFunction("writeSnapshot") { (json: String) throws in
      // Atomic: the extension never reads half a file.
      try Data(json.utf8).write(to: try Self.snapshotURL(), options: .atomic)
    }

    AsyncFunction("removeSnapshot") { () throws in
      do {
        try FileManager.default.removeItem(at: try Self.snapshotURL())
      } catch CocoaError.fileNoSuchFile {
        // Nothing written yet.
      }
    }

    Function("reloadTimelines") {
      WidgetCenter.shared.reloadTimelines(ofKind: GhostexWidgetStore.kind)
    }
  }

  private static func snapshotURL() throws -> URL {
    guard let url = GhostexWidgetStore.snapshotURL() else { throw NoAppGroupException() }
    return url
  }
}

final class NoAppGroupException: Exception {
  override var reason: String {
    "The App Group container for the widgets is not available (GhostexAppGroup in Info.plist, App Group entitlement)"
  }
}
