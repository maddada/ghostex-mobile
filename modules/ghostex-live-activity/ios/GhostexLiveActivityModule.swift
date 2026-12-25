import ActivityKit
import ExpoModulesCore

/// Starts, updates and ends the one Ghostex Live Activity for `src/notifications/liveActivity.ts`. The
/// views live in the widget extension (`Extension/`); both sides share `Shared/GhostexActivityAttributes.swift`.
///
/// No call passes an `AlertConfiguration`: the activity updates silently, the notification carries the sound.
///
/// The activity is requested with a push token, and on iOS 17.2 and later the app also takes the push-to-start
/// token, so a computer can update the activity (and start one) through Apple's push service while iOS keeps the
/// app suspended. Each token reaches the app as an `onPushToken` event (`kind` "update" or "start", `token` hex)
/// and stays readable through `pushTokens()`; the module never logs or stores one.
///
/// CDXC:Notifications 2026-11-11 WHY: User: "why does it always say Not current? pls fix both". The app could
/// update the activity only while it ran, so with the phone locked the content went past its stale date within
/// minutes. Live Activity pushes (`apns-push-type: liveactivity`) are the way iOS keeps one current from a server;
/// Expo's push service does not carry them, so the computer side needs Apple's service with the push key.
public final class GhostexLiveActivityModule: Module {
  /// The latest tokens iOS issued, hex: the running activity's update token and the push-to-start token.
  private var latestTokens: [String: String] = [:]
  /// The activities whose token updates are already observed, by activity id.
  private var observed: Set<String> = []
  private var startTokenTask: Task<Void, Never>?
  /// The states of the tapped answers (`GhostexAnswerLog`), removed in `OnDestroy`.
  private var answersObserver: NSObjectProtocol?
  /// Every write of this module to the activity (start, update, end), one after another and in one order with the
  /// pager's taps (`GhostexActivityPageIntent`, which writes by itself); closed in `OnDestroy`.
  private let writes = GhostexActivityWrites(in: GhostexActivityAttributes.order)
  /// Guards `latestTokens` and `observed`: the async functions and the token streams run on different threads.
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("GhostexLiveActivity")

    Events("onPushToken")

    OnCreate {
      // An activity that outlived the last run keeps its token: observe it again.
      for activity in GhostexActivityAttributes.liveActivities() {
        self.observeTokens(of: activity)
      }
      self.observeStartTokens()
      self.observeAnswers()
    }

    OnDestroy {
      self.startTokenTask?.cancel()
      if let answersObserver = self.answersObserver {
        NotificationCenter.default.removeObserver(answersObserver)
        self.answersObserver = nil
      }
      // An update still queued writes nothing after this, and no ActivityKit call is admitted any more; a tap on the
      // pager writes again once the next module is up.
      self.writes.close()
    }

    // Reads ActivityKit's in-process list; no I/O.
    Function("hasActivity") { () -> Bool in
      !GhostexActivityAttributes.liveActivities().isEmpty
    }

    // The latest tokens by kind ("update", "start"); empty until iOS issued one.
    Function("pushTokens") { () -> [String: String] in
      self.locked { self.latestTokens }
    }

    AsyncFunction("start") { (stateJson: String, staleDateMs: Double) async throws in
      let (state, staleDate) = try Self.decode(stateJson, staleDateMs)
      try await self.writes.run {
        if let activity = GhostexActivityAttributes.liveActivities().first {
          let next = try self.content(state, staleDate: staleDate, on: activity)
          guard await self.writes.call({ await activity.show(next.state, staleDate: next.staleDate) }) != nil else { return }
          self.observeTokens(of: activity)
          return
        }
        let first = try self.content(state, staleDate: staleDate, on: nil)
        let content = ActivityContent(state: first.state, staleDate: first.staleDate)
        let requested: Activity<GhostexActivityAttributes>?
        do {
          requested = try self.writes.callLocked {
            try Activity.request(attributes: GhostexActivityAttributes(), content: content, pushType: .token)
          }
        } catch {
          // A build without the push entitlement, or push refused: the activity still runs, updated by the app.
          do {
            requested = try self.writes.callLocked {
              try Activity.request(attributes: GhostexActivityAttributes(), content: content, pushType: nil)
            }
          } catch {
            throw LiveActivityRequestException(error.localizedDescription)
          }
        }
        // None when the module was torn down before the request: nothing was started.
        guard let activity = requested else { return }
        self.observeTokens(of: activity)
      }
    }

    AsyncFunction("update") { (stateJson: String, staleDateMs: Double) async throws in
      let (state, staleDate) = try Self.decode(stateJson, staleDateMs)
      try await self.writes.run {
        // One activity per phone: any other one, left from an earlier run, is ended. Each ActivityKit call is
        // admitted only while the module is not torn down, after its payload is read and built.
        for (index, activity) in GhostexActivityAttributes.liveActivities().enumerated() {
          if index == 0 {
            let next = try self.content(state, staleDate: staleDate, on: activity)
            guard await self.writes.call({ await activity.show(next.state, staleDate: next.staleDate) }) != nil else { return }
          } else {
            let ended: Void? = await self.writes.call { await activity.end(nil, dismissalPolicy: .immediate) }
            guard ended != nil else { return }
          }
        }
      }
    }

    AsyncFunction("end") { () async throws in
      try await self.writes.run {
        for activity in Activity<GhostexActivityAttributes>.activities {
          guard await self.writes.call({ await activity.end(nil, dismissalPolicy: .immediate) }) != nil else { return }
        }
      }
      _ = self.locked { self.latestTokens.removeValue(forKey: "update") }
    }
  }

  private func locked<Result>(_ body: () -> Result) -> Result {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }

  /// iOS 17.2 and later: the token a computer starts an activity with while the app is suspended.
  private func observeStartTokens() {
    guard #available(iOS 17.2, *) else { return }
    startTokenTask = Task { [weak self] in
      for await data in Activity<GhostexActivityAttributes>.pushToStartTokenUpdates {
        self?.publish(kind: "start", token: data)
      }
    }
  }

  private func observeTokens(of activity: Activity<GhostexActivityAttributes>) {
    guard locked({ observed.insert(activity.id).inserted }) else { return }
    if let token = activity.pushToken {
      publish(kind: "update", token: token)
    }
    Task { [weak self] in
      for await data in activity.pushTokenUpdates {
        self?.publish(kind: "update", token: data)
      }
    }
  }

  private func publish(kind: String, token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    let changed = locked { () -> Bool in
      guard latestTokens[kind] != hex else { return false }
      latestTokens[kind] = hex
      return true
    }
    guard changed else { return }
    sendEvent("onPushToken", ["kind": kind, "token": hex])
  }

  /// What became of the answers tapped on the widgets and the Live Activity (`GhostexAnswerLog` in
  /// `modules/ghostex-widgets/ios/Shared`, which posts them on every change; keep the names and the key in step). Asks
  /// for them once, since the answer that started the app is older than this module.
  private func observeAnswers() {
    answersObserver = NotificationCenter.default.addObserver(
      forName: Notification.Name("io.ghostex.liveActivity.answers"), object: nil, queue: nil
    ) { [weak self] note in
      guard let text = note.userInfo?["entries"] as? String else { return }
      do {
        let answers = try JSONDecoder().decode([GhostexActivityAnswer].self, from: Data(text.utf8))
        self?.writes.show(answers, in: GhostexActivityAttributes.liveActivities)
      } catch {
        NSLog("GhostexLiveActivity: the state of an answer could not be read: %@", "\(error)")
      }
    }
    NotificationCenter.default.post(name: Notification.Name("io.ghostex.liveActivity.answersAsked"), object: nil)
  }

  /// The app's content state and stale date from JavaScript.
  private static func decode(_ stateJson: String, _ staleDateMs: Double) throws -> (GhostexActivityContent, Date) {
    do {
      let state = try JSONDecoder().decode(GhostexActivityContent.self, from: Data(stateJson.utf8))
      return (state, Date(timeIntervalSince1970: staleDateMs / 1000))
    } catch {
      throw InvalidLiveActivityStateException(String(describing: error))
    }
  }

  /// The pager's place and the tapped answers live in the content state and the app's state carries neither: the place
  /// `activity` shows when the write runs stays while nothing but times changed or an answer is under way, else page 1
  /// (`GhostexActivityWrites.content`); fitted into ActivityKit's 4 KB.
  private func content(
    _ state: GhostexActivityContent, staleDate: Date, on activity: Activity<GhostexActivityAttributes>?
  ) throws -> (state: GhostexActivityContent, staleDate: Date?) {
    do {
      return try writes.content(state, staleDate: staleDate, on: activity)
    } catch {
      throw InvalidLiveActivityStateException(String(describing: error))
    }
  }
}

final class InvalidLiveActivityStateException: GenericException<String> {
  override var reason: String {
    "The Live Activity content state is not valid: \(param)"
  }
}

final class LiveActivityRequestException: GenericException<String> {
  override var reason: String {
    "iOS did not start the Live Activity: \(param)"
  }
}
