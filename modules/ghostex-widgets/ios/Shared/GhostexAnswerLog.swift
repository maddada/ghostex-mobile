import Foundation

/// What became of one tapped answer, as the Live Activity's content (`GhostexActivityAnswer`, same keys) and the widgets'
/// file (`GhostexAnswerStore`) carry it. It names the approval, never the command's text.
public struct GhostexAnswerEntry: Codable, Hashable, Sendable {
  public enum State: String, Codable, Hashable, Sendable {
    /// On its way; past `until` nobody learned what became of it.
    case sending
    /// The computer took it; the approval shows until the app's next data, or `until`.
    case sent
    case notSent
    /// Handed over, and no word from the computer: it may still count.
    case noReply
  }

  public var machineId: String
  public var sessionId: String
  public var requestId: String
  /// The answered command's `GhostexApprovalRequest.fingerprint`.
  public var command: String
  public var approve: Bool
  public var state: State
  /// When `sending` and `sent` end without a word, in seconds since 1970.
  public var until: Int

  public func isUnderWay(at now: Date) -> Bool {
    (state == .sending || state == .sent) && now.timeIntervalSince1970 < Double(until)
  }

  /// What a card says of this answer at `now`, on the widgets and the Live Activity alike. One the computer took still
  /// reads "Sending…" until its approval goes; one whose time is up without a word reads "No reply", also when iOS
  /// ended the app on the way.
  func shown(at now: Date) -> GhostexTappedAnswer? {
    switch state {
    case .sending: return .init(approve: approve, state: isUnderWay(at: now) ? .sending : .noReply)
    case .sent: return isUnderWay(at: now) ? .init(approve: approve, state: .sending) : nil
    case .notSent: return .init(approve: approve, state: .notSent)
    case .noReply: return .init(approve: approve, state: .noReply)
    }
  }

  /// The computer took it and its time is up while its approval still shows: the approval gets no second answer.
  func isSpent(at now: Date) -> Bool { state == .sent && !isUnderWay(at: now) }

  var card: GhostexCardKey {
    GhostexCardKey(machineId: machineId, sessionId: sessionId, requestId: requestId, command: command)
  }
}

extension GhostexBoardSession {
  /// This session with what became of the answer tapped for exactly the approval and the command it shows.
  func answered(_ answers: [GhostexAnswerEntry], at now: Date) -> Self {
    guard !answers.isEmpty, approval?.command != nil else { return self }
    let card = GhostexCardKey(self)
    guard let entry = answers.last(where: { $0.card == card }) else { return self }
    var session = self
    session.answer = entry.shown(at: now)
    if entry.isSpent(at: now) { session.approval?.answerable = false }
    return session
  }
}

/// The tapped answers in the App Group, for the widgets (a file of its own, like the pager's): only `GhostexAnswerLog`
/// writes it, in the app's process, where iOS runs the answer intents. The app's JavaScript writes the snapshot as a
/// whole from what it knows, so an entry in there would be lost with its next write.
public enum GhostexAnswerStore {
  static let fileName = "widget-answers.json"

  public static func entries() -> [GhostexAnswerEntry] {
    guard let url = GhostexWidgetStore.url(fileName) else { return [] }
    return stored(at: url)
  }

  static func write(_ entries: [GhostexAnswerEntry]) throws {
    guard let url = GhostexWidgetStore.url(fileName) else { throw GhostexIntentError.noAppGroup }
    try write(entries, to: url)
  }

  static func write(_ entries: [GhostexAnswerEntry], to url: URL) throws {
    try JSONEncoder().encode(entries).write(to: url, options: .atomic)
  }

  /// The entries kept; none before the first tap wrote the file. A file that cannot be read or decoded counts as none,
  /// with a line in the log.
  static func stored(at url: URL) -> [GhostexAnswerEntry] {
    guard FileManager.default.fileExists(atPath: url.path) else { return [] }
    do {
      return try JSONDecoder().decode([GhostexAnswerEntry].self, from: Data(contentsOf: url))
    } catch {
      NSLog("GhostexWidgets: the file of the tapped answers could not be read, none is shown: %@", "\(error)")
      return []
    }
  }
}

/// The answers tapped on the widgets and the Live Activity. While one is under way for an approval, no second one goes
/// out for it, also after a restart of the app: the shown content cannot tell, since a computer's push replaces it and
/// a widget is drawn late.
///
/// Every change is stored for the widgets (`GhostexAnswerStore`) and told to the app's Live Activity module, which
/// writes it into the activity; the two pods do not know each other, so that goes through `NotificationCenter`.
@MainActor
public final class GhostexAnswerLog {
  /// Keep in step with `GhostexLiveActivityModule.swift`.
  public static let changed = Notification.Name("io.ghostex.liveActivity.answers")
  /// The module asks for the entries when it comes up: an answer that starts the app is logged before there is one.
  public static let asked = Notification.Name("io.ghostex.liveActivity.answersAsked")
  /// The entries as JSON (`[GhostexAnswerEntry]`).
  public static let entriesKey = "entries"

  /// Longer than an answer can take: `GhostexAnswerEnvironment.coldStartWait` and `GhostexAnswerRelay.timeout` (25 s).
  public static let limit: TimeInterval = 30

  public static let shared: GhostexAnswerLog = {
    let log = GhostexAnswerLog(kept: GhostexAnswerStore.entries(), store: GhostexAnswerStore.write) { entries in
      let text = String(decoding: try JSONEncoder().encode(entries), as: UTF8.self)
      NotificationCenter.default.post(name: changed, object: nil, userInfo: [entriesKey: text])
    }
    NotificationCenter.default.addObserver(forName: asked, object: nil, queue: nil) { _ in
      Task { @MainActor in log.announce() }
    }
    // The module may have asked before this log was there.
    if !log.entries.isEmpty { log.announce() }
    return log
  }()

  /// One tap; `card` is nil on a button an earlier version drew, which names no command and is not logged.
  public struct Tap {
    let card: GhostexCardKey?
    let number: Int
  }

  private var logged: [GhostexCardKey: (entry: GhostexAnswerEntry, tap: Int)] = [:]
  private var taps = 0
  private let store: ([GhostexAnswerEntry]) throws -> Void
  private let tell: ([GhostexAnswerEntry]) throws -> Void

  /// `kept`: the entries an earlier process of the app stored.
  public init(
    kept: [GhostexAnswerEntry], store: @escaping ([GhostexAnswerEntry]) throws -> Void,
    tell: @escaping ([GhostexAnswerEntry]) throws -> Void
  ) {
    self.store = store
    self.tell = tell
    for entry in kept {
      taps += 1
      logged[entry.card] = (entry, taps)
    }
  }

  public var entries: [GhostexAnswerEntry] { logged.values.sorted { $0.tap < $1.tap }.map(\.entry) }

  /// Logs the tap as on its way; nil while an earlier answer to the same approval still is.
  public func begin(_ answer: GhostexAnswer, now: Date) -> Tap? {
    taps += 1
    guard let command = answer.command else { return Tap(card: nil, number: taps) }
    let card = GhostexCardKey(
      machineId: answer.machineId, sessionId: answer.sessionId, requestId: answer.requestId, command: command)
    if logged[card]?.entry.isUnderWay(at: now) == true { return nil }
    let entry = GhostexAnswerEntry(
      machineId: answer.machineId, sessionId: answer.sessionId, requestId: answer.requestId, command: command,
      approve: answer.decision == .approve, state: .sending,
      until: Int((now.timeIntervalSince1970 + Self.limit).rounded(.up)))
    logged[card] = (entry, taps)
    publish()
    return Tap(card: card, number: taps)
  }

  /// Logs what became of `tap`, unless a later tap took its place. `snapshot`: the app's data now. A request that is gone
  /// or asks another command now says nothing: a word there would stand at a command that was not answered.
  public func settle(_ tap: Tap, _ outcome: GhostexAnswerOutcome, now: Date, snapshot: GhostexBoardSnapshot?) {
    guard let card = tap.card, let current = logged[card], current.tap == tap.number else { return }
    var entry = current.entry
    switch outcome {
    case .sent: entry.state = .sent
    case .noReply: entry.state = .noReply
    case .locked, .stale, .notAnswerable, .transportUnavailable, .failed: entry.state = .notSent
    case .gone, .changed, .underWay:
      logged[card] = nil
      dropEnded(now: now, snapshot: snapshot)
      publish()
      return
    }
    logged[card] = (entry, tap.number)
    dropEnded(now: now, snapshot: snapshot)
    publish()
  }

  /// Drops every answer that is no longer under way and whose approval the app's data no longer has with its command:
  /// nothing shows it any more. Without data to look in all stay.
  private func dropEnded(now: Date, snapshot: GhostexBoardSnapshot?) {
    guard let snapshot else { return }
    logged = logged.filter { card, value in
      if value.entry.isUnderWay(at: now) { return true }
      let entry = value.entry
      let asked = snapshot.approval(
        requestId: entry.requestId, machineId: entry.machineId, sessionId: entry.sessionId)?.approval
      // An approval whose command the app must not show just now is still the same one.
      return asked.map { ($0.fingerprint ?? card.command) == card.command } ?? false
    }
  }

  private func publish() {
    do {
      try store(entries)
    } catch {
      // Only what the widgets show hangs on it: the answer goes out all the same.
      NSLog("GhostexWidgets: the state of an answer could not be stored for the widgets: %@", "\(error)")
    }
    announce()
  }

  /// Tells the Live Activity module every entry.
  private func announce() {
    do {
      try tell(entries)
    } catch {
      NSLog("GhostexWidgets: the state of an answer could not be shown: %@", "\(error)")
    }
  }
}
