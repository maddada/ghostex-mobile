import AppIntents
import Foundation
import WidgetKit

// Approve/Deny of the widgets and the Live Activity, and the widgets' pager: an answer names exactly the shown request
// and the command its card showed, on every part of a long one alike, never leaves a locked phone and pauses on old
// data of its computer. The Live Activity's pager is `GhostexActivityPageIntent` in
// `modules/ghostex-live-activity/ios/Shared`.
//
// Compiled into the app (`GhostexWidgets` pod) and the widget extension: the extension needs the types for
// `Button(intent:)`; the answer is a `LiveActivityIntent`, which iOS runs in the app's process, where the app's link to
// its computers is. It goes through `GhostexAnswerTransport`, which the app's module registers (`GhostexAnswerRelay`);
// the intent may start the app, so it waits a bounded time for the module.

/// The answer to one request, naming exactly the request id and the command the card showed.
public struct GhostexAnswer: Hashable, Sendable {
  public enum Decision: String, Hashable, Sendable { case approve, deny }

  public let requestId: String
  public let machineId: String
  public let sessionId: String
  /// The shown command's `GhostexApprovalRequest.fingerprint`; nil on a button an earlier version drew.
  public let command: String?
  public let decision: Decision

  public init(requestId: String, machineId: String, sessionId: String, command: String?, decision: Decision) {
    self.requestId = requestId
    self.machineId = machineId
    self.sessionId = sessionId
    self.command = command
    self.decision = decision
  }
}

/// How an answer reaches the computer. The app's module registers `GhostexAnswerRelay`.
public protocol GhostexAnswerTransport: Sendable {
  /// `command`: the text the answer is for, so the app can compare it with the chat's card once more before it sends.
  func send(_ answer: GhostexAnswer, command: String) async throws
}

/// What became of a tap on Approve or Deny.
public enum GhostexAnswerOutcome: Equatable, Sendable {
  case sent
  /// The phone is locked: nothing is sent; the card shows the unlock hint.
  case locked
  /// The request is no longer in the app's data (answered elsewhere, or gone): nothing is sent.
  case gone
  /// The data is old: Approve/Deny pause.
  case stale
  /// The app's card does not answer it with exact buttons, or the app has no text for it.
  case notAnswerable
  /// The request asks another command than the card showed, or the button names none: nothing is sent.
  case changed
  /// No transport is registered in this build.
  case transportUnavailable
  case failed(String)
  /// Handed over, and no word came back in time: the answer may still count.
  case noReply
  /// An earlier answer to the same approval is still under way (`GhostexAnswerLog`): nothing is sent.
  case underWay
}

/// An error of a transport that says what became of the answer; any other one counts as `failed`.
public protocol GhostexAnswerFailure: Error {
  var outcome: GhostexAnswerOutcome { get }
}

/// The rules every answer passes before anything is sent, independent of where it was tapped.
public enum GhostexAnswerCore {
  /// `snapshot`: the app's current data.
  public static func answer(
    _ answer: GhostexAnswer, now: Date, unlocked: Bool, snapshot: GhostexBoardSnapshot?,
    transport: GhostexAnswerTransport?
  ) async -> GhostexAnswerOutcome {
    guard unlocked else { return .locked }
    guard
      let snapshot,
      let session = snapshot.approval(
        requestId: answer.requestId, machineId: answer.machineId, sessionId: answer.sessionId),
      let request = session.approval
    else { return .gone }
    // Only its own computer's data counts: `staleAt` holds for every session that is not `lastKnown`.
    guard now < snapshot.staleAt, !session.lastKnown else { return .stale }
    guard request.offersButtons, let command = request.command else { return .notAnswerable }
    guard let shown = answer.command, shown == request.fingerprint else { return .changed }
    guard let transport else { return .transportUnavailable }
    do {
      try await transport.send(answer, command: command)
      return .sent
    } catch {
      return (error as? GhostexAnswerFailure)?.outcome ?? .failed(String(describing: error))
    }
  }

  /// A tap on Approve or Deny: logged as on its way before anything is sent, then with what became of it. While an
  /// earlier answer to the same approval is under way nothing is sent. `redraw` asks iOS for new widgets, once the
  /// answer is logged and once its result is, whatever that is. iOS keeps the tapped widget as it is until the intent
  /// ends; the others say "Sending…" as soon as iOS draws them.
  @MainActor
  public static func tap(
    _ answer: GhostexAnswer, log: GhostexAnswerLog, now: () -> Date, snapshot: () -> GhostexBoardSnapshot?,
    redraw: () -> Void, within: UInt64 = GhostexAnswerEnvironment.coldStartWait,
    sleep: @Sendable (UInt64) async throws -> Void = { try await Task.sleep(nanoseconds: $0) }
  ) async -> GhostexAnswerOutcome {
    guard let tap = log.begin(answer, now: now()) else { return .underWay }
    redraw()
    let outcome = await answerWhenReady(answer, now: now, snapshot: snapshot, within: within, sleep: sleep)
    log.settle(tap, outcome, now: now(), snapshot: snapshot())
    redraw()
    return outcome
  }

  /// An answer intent's run: waits up to `within` for the app's module to register the lock reader and the transport
  /// (an intent may start the app, and the module comes up with it), then reads the lock state and the app's data and
  /// passes the rules of `answer`. Nothing registered in time: the answer is not sent.
  @MainActor
  public static func answerWhenReady(
    _ answer: GhostexAnswer, now: () -> Date, snapshot: () -> GhostexBoardSnapshot?,
    within: UInt64 = GhostexAnswerEnvironment.coldStartWait,
    sleep: @Sendable (UInt64) async throws -> Void = { try await Task.sleep(nanoseconds: $0) }
  ) async -> GhostexAnswerOutcome {
    guard let environment = await GhostexAnswerEnvironment.ready(within: within, sleep: sleep) else {
      return .failed("the app did not register its answer path in time")
    }
    return await self.answer(
      answer, now: now(), unlocked: environment.isDeviceUnlocked(), snapshot: snapshot(),
      transport: environment.transport)
  }
}

/// What the app registers at start (`GhostexWidgetsModule`): whether the device is unlocked, and the transport once
/// there is one.
/// Without a lock reader every answer counts as locked; without a transport nothing is sent.
@MainActor
public enum GhostexAnswerEnvironment {
  public static var isDeviceUnlocked: (@MainActor () -> Bool)?
  public static var transport: GhostexAnswerTransport?

  /// How long an answer intent waits for the app's module. An intent that starts the app runs while the app comes
  /// up; iOS gives an App Intent about 30 s, and the answer itself may take up to `GhostexAnswerRelay.timeout` (20 s)
  /// after this wait.
  public static let coldStartWait: UInt64 = 5 * NSEC_PER_SEC
  /// How often the wait looks again.
  static let readyPoll: UInt64 = 100 * NSEC_PER_MSEC

  /// The lock reader and the transport once both are registered, looking every `readyPoll` for up to `within`; nil
  /// when they are not registered by then.
  public static func ready(
    within: UInt64, sleep: @Sendable (UInt64) async throws -> Void
  ) async -> (isDeviceUnlocked: @MainActor () -> Bool, transport: GhostexAnswerTransport)? {
    var waited: UInt64 = 0
    while true {
      if let isDeviceUnlocked, let transport { return (isDeviceUnlocked, transport) }
      guard waited < within else { return nil }
      do {
        try await sleep(readyPoll)
      } catch {
        return nil
      }
      waited += readyPoll
    }
  }
}

/// The place each widget size shows, kept in the App Group (a file, like the snapshot) so a tap on ‹ or › survives the
/// widget's reload. Keyed by widget family; the Live Activity keeps its place in its content state instead.
public enum GhostexPagerStore {
  static let fileName = "widget-pager.json"

  public static func place(for family: String) -> GhostexPlace {
    guard let url = GhostexWidgetStore.url(fileName) else { return .start }
    return stored(at: url)[family] ?? .start
  }

  public static func set(_ place: GhostexPlace, for family: String) throws {
    try change { $0[family] = place }
  }

  /// An answer was tapped for `card`: see `staying`. `family`: the widget it was tapped on, nil on the Live Activity.
  static func stay(on card: GhostexCardKey, tappedIn family: String?, board: GhostexBoard?) throws {
    try change { $0 = staying($0, on: card, tappedIn: family, board: board) }
  }

  /// `places` with every widget that shows `card` standing on it by name, so an approval that comes before it does not
  /// take its place while the answer is under way or after it failed; once the approval is gone the widget shows its
  /// first page, as for any place that is gone. The tapped widget shows it for certain; it may have been drawn from
  /// older data than `board`, which tells what the others show.
  static func staying(
    _ places: [String: GhostexPlace], on card: GhostexCardKey, tappedIn family: String?, board: GhostexBoard?
  ) -> [String: GhostexPlace] {
    let surfaces: [String: GhostexSurface] = [
      "small": .small, "medium": .medium, "large": .large(usage: board?.usageBars.isEmpty == false),
    ]
    var next = places
    for (size, surface) in surfaces where places[size]?.card != card {
      var shows = size == family
      if !shows, let board {
        // How many rows a card leaves room for is known only where it is drawn: with none, a widget left on its list
        // counts as standing there.
        let plan = GhostexBoardPlan(
          board: board, surface: surface, place: places[size] ?? .start, controls: true, terminalCards: true,
          rowsBelow: { _ in 0 })
        if case let .approval(session, _, _, _, _, _) = plan.page { shows = GhostexCardKey(session) == card }
      }
      if shows { next[size] = .card(card) }
    }
    return next
  }

  private static func change(_ body: (inout [String: GhostexPlace]) -> Void) throws {
    guard let url = GhostexWidgetStore.url(fileName) else { throw GhostexIntentError.noAppGroup }
    let kept = stored(at: url)
    var places = kept
    body(&places)
    guard places != kept else { return }
    try JSONEncoder().encode(places).write(to: url, options: .atomic)
  }

  /// The places kept per family; none before the first tap wrote the file. A file that cannot be read or decoded, also
  /// the page numbers an earlier version kept, counts as none (every widget shows its first page and the next tap
  /// writes the file anew), with a line in the log.
  static func stored(at url: URL) -> [String: GhostexPlace] {
    guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
    do {
      return try JSONDecoder().decode([String: GhostexPlace].self, from: Data(contentsOf: url))
    } catch {
      NSLog("GhostexWidgets: the widget pager file could not be read, the first page is shown: %@", "\(error)")
      return [:]
    }
  }
}

extension GhostexBoardSnapshot {
  /// The app's current data in the App Group, as an intent checks a tap against it; nil without a readable one.
  static func stored() -> GhostexBoardSnapshot? {
    guard let url = GhostexWidgetStore.snapshotURL() else { return nil }
    return read(FileManager.default.contents(atPath: url.path))
  }
}

public enum GhostexIntentError: Error, CustomLocalizedStringResourceConvertible {
  case noAppGroup
  case notSent(GhostexAnswerOutcome)

  public var localizedStringResource: LocalizedStringResource {
    switch self {
    case .noAppGroup: return "The widgets' shared storage is not available."
    case .notSent(.locked): return "Unlock your iPhone to answer."
    case .notSent(.gone): return "This request was already answered or is gone."
    case .notSent(.stale): return "Approvals are paused until Ghostex has current data."
    case .notSent(.notAnswerable): return "Answer this request in Ghostex."
    case .notSent(.changed): return "This request asks something else now."
    case .notSent(.transportUnavailable): return "Answering from here is not available in this build."
    case .notSent(.noReply): return "The computer did not reply."
    case .notSent: return "The answer did not reach the computer."
    }
  }
}

@available(iOS 17.0, *)
public struct GhostexWidgetPageIntent: AppIntent {
  public static let title: LocalizedStringResource = "Show page"
  public static let isDiscoverable = false

  @Parameter(title: "Widget size") public var family: String
  /// `GhostexPlace.text`; nil on an arrow an earlier version drew, which leads to the start.
  @Parameter(title: "Place") public var place: String?

  public init() {}

  public init(family: String, place: String) {
    self.family = family
    self.place = place
  }

  public func perform() async throws -> some IntentResult {
    // The widget may show older data than the app has: an approval that changed since is not opened.
    let sessions = GhostexBoardSnapshot.stored()?.sessions.map(\.boardSession) ?? []
    let target = try place.map(GhostexPlace.init(text:)) ?? .start
    try GhostexPagerStore.set(target.ifCurrent(in: sessions), for: family)
    return .result()
  }
}

// `LiveActivityIntent` exists only on iOS; the rules above also build on macOS, where the answer path's tests run.
#if os(iOS)
@available(iOS 17.0, *)
public struct GhostexAnswerIntent: LiveActivityIntent {
  public static let title: LocalizedStringResource = "Answer request"
  public static let isDiscoverable = false
  /// iOS asks to unlock before it runs the intent; the lock check in `GhostexAnswerCore` holds regardless.
  public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Request") public var requestId: String
  @Parameter(title: "Computer") public var machineId: String
  @Parameter(title: "Session") public var sessionId: String
  /// `GhostexApprovalRequest.fingerprint`; nil on a button an earlier version drew, whose tap sends nothing.
  @Parameter(title: "Command") public var command: String?
  @Parameter(title: "Approve") public var approve: Bool
  /// The widget the button stands on; nil on the Live Activity and on a button an earlier version drew.
  @Parameter(title: "Widget size") public var family: String?

  public init() {}

  public init(request: GhostexApprovalRequest, session: GhostexBoardSession, approve: Bool, family: String?) {
    requestId = request.requestId
    machineId = session.machineId
    sessionId = session.sessionId
    command = request.fingerprint
    self.approve = approve
    self.family = family
  }

  public func perform() async throws -> some IntentResult {
    if let command {
      let card = GhostexCardKey(machineId: machineId, sessionId: sessionId, requestId: requestId, command: command)
      do {
        try GhostexPagerStore.stay(on: card, tappedIn: family, board: GhostexBoardSnapshot.stored()?.board(at: Date()))
      } catch {
        // Only the widgets' page hangs on it: the answer goes out all the same.
        NSLog("GhostexWidgets: the widgets' place could not be kept: %@", "\(error)")
      }
    }
    let outcome = await GhostexAnswerCore.tap(
      GhostexAnswer(
        requestId: requestId, machineId: machineId, sessionId: sessionId, command: command,
        decision: approve ? .approve : .deny),
      log: .shared, now: Date.init, snapshot: GhostexBoardSnapshot.stored,
      redraw: { WidgetCenter.shared.reloadTimelines(ofKind: GhostexWidgetStore.kind) })
    // The earlier answer says what became of it.
    if outcome == .underWay { return .result() }
    guard outcome == .sent else { throw GhostexIntentError.notSent(outcome) }
    return .result()
  }
}
#endif
