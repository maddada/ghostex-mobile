import CryptoKit
import Foundation

// The one model behind every surface of the approved widget and Live Activity design: the Home Screen
// widgets (small, medium, large, StandBy), the Lock Screen card and every Dynamic Island presentation read their
// sessions, counts and pages from here, so they agree on order, paging and when Approve/Deny are offered.
//
// Compiled into the app (the `GhostexWidgets` pod, where the answer intent runs) and into the widget
// extension (the views). It holds no view code; `GhostexBoardPlan` holds the page rules of every surface.

/// A session's state in urgency order: approval → question → error → finished and waiting → working,
/// idle last (grey, no dot).
public enum GhostexSessionStatus: String, Codable, Hashable, Sendable, CaseIterable {
  case approval
  case question
  case error
  /// A turn that is over and unread: the dot, the place in the order and the symbol of `waiting`, its own word and count.
  case finished
  case waiting
  case working
  case idle

  /// The dots in the set's order; idle has none, finished sessions stand under the one of `waiting`.
  public static let urgencyOrder: [GhostexSessionStatus] = [.approval, .question, .error, .waiting, .working]

  /// The states that share this dot, in the order their numbers are named.
  public var statesOfDot: [GhostexSessionStatus] { self == .waiting ? [.finished, .waiting] : [self] }

  public var rank: Int {
    let place: GhostexSessionStatus = self == .finished ? .waiting : self
    return Self.allCases.firstIndex(of: place) ?? Self.allCases.count
  }

  public var isActive: Bool { self != .idle }

  /// The neutral state word beside the dot.
  public var word: String {
    switch self {
    case .approval: return "Needs you"
    case .question: return "has a question"
    case .error: return "failed"
    case .finished: return "finished"
    case .waiting: return "waiting"
    case .working: return "working"
    case .idle: return ""
    }
  }

  /// The compact island groups the urgent states on the leading wing and the passive ones on the trailing wing.
  public var isUrgent: Bool { self == .approval || self == .question || self == .error }
}

/// One dot of a header or an island with its number. Finished and waiting sessions share a dot: the number is their sum,
/// the words name each with its own ("1 finished, 1 waiting").
public struct GhostexCountGroup: Hashable, Sendable {
  public struct Part: Hashable, Sendable {
    public var status: GhostexSessionStatus
    public var count: Int
  }
  /// The dot's state.
  public var status: GhostexSessionStatus
  /// Each counted state of the dot, none of them zero.
  public var parts: [Part]

  public init(status: GhostexSessionStatus, parts: [Part]) {
    self.status = status
    self.parts = parts
  }

  public init(status: GhostexSessionStatus, count: Int) {
    self.init(status: status, parts: [Part(status: status, count: count)])
  }

  public var count: Int { parts.reduce(0) { $0 + $1.count } }

  /// The number and word of each part, as the header shows and VoiceOver reads them.
  public var text: String { parts.map { "\($0.count) \($0.status.word)" }.joined(separator: ", ") }
}

/// The request an approval card answers. Only the app's own approval data fills it: the command text is never part of
/// anything that leaves the phone in the clear.
public struct GhostexApprovalRequest: Codable, Hashable, Sendable {
  /// The computer's id for the request; an answer names exactly this id.
  public var requestId: String
  /// The command as the app's approval card shows it; nil when the app does not have it (a request known only from a
  /// push). Without it Approve/Deny pause (a lasting rule: they return only once the app has the text).
  public var command: String?
  /// The command with its hidden characters written out, as the app's approval card draws it; only where that differs
  /// from `command`. For the eye alone: an answer and its fingerprint are for `command`.
  public var display: String?
  /// Whether the app's approval card answers it with exact buttons. False: no Approve/Deny here; the set has no
  /// approved card for it yet, so it renders like a request without text (paused).
  public var answerable: Bool

  public init(requestId: String, command: String?, display: String? = nil, answerable: Bool) {
    self.requestId = requestId
    self.command = command
    self.display = display
    self.answerable = answerable
  }

  private enum CodingKeys: String, CodingKey { case requestId, command, display, answerable }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    requestId = try container.decode(String.self, forKey: .requestId)
    command = try container.decodeIfPresent(String.self, forKey: .command).flatMap { $0.isEmpty ? nil : $0 }
    display = try container.decodeIfPresent(String.self, forKey: .display).flatMap { $0.isEmpty ? nil : $0 }
    // Absent means "not known to be answerable": no button is offered on a guess.
    answerable = try container.decodeIfPresent(Bool.self, forKey: .answerable) ?? false
  }

  /// Approve/Deny may be offered for it: its text is in the app and the app's card answers it with exact buttons.
  public var offersButtons: Bool { answerable && command != nil && !requestId.isEmpty }

  /// The text a card draws; nil without the command.
  public var shownText: String? { command.map { display ?? $0 } }

  /// Tells this command from any other: SHA-256 of its text, in hex; nil without the text.
  public var fingerprint: String? {
    command.map { SHA256.hash(data: Data($0.utf8)).map { String(format: "%02x", $0) }.joined() }
  }
}

/// An answer tapped for an approval, as its card shows it: on its way (the buttons rest), or not confirmed (the
/// buttons are back). A confirmed one says nothing of its own; its approval goes.
public struct GhostexTappedAnswer: Hashable, Sendable {
  public enum State: Hashable, Sendable { case sending, notSent, noReply }

  public var approve: Bool
  public var state: State

  public init(approve: Bool, state: State) {
    self.approve = approve
    self.state = state
  }

  /// The tapped button's title.
  public var choice: String { approve ? "Approve" : "Deny" }

  public var word: String {
    switch state {
    case .sending: return "Sending…"
    case .notSent: return "Not sent"
    case .noReply: return "No reply"
    }
  }
}

/// One session as every surface shows it.
public struct GhostexBoardSession: Hashable, Sendable {
  /// The session a row opens (`ghostex://session?machineId=…&sessionId=…`); empty ids open the app.
  public var machineId: String
  public var sessionId: String
  /// The leading name (agent, or the session's name with "Show session names" on).
  public var name: String
  public var icon: String
  public var tint: UInt32
  public var project: String
  /// The computer's name, only while sessions of more than one computer show.
  public var computer: String?
  public var status: GhostexSessionStatus
  /// Since when the session is in its state; nil when its computer sends no time for it (the row shows no time).
  public var since: Date?
  /// When that time ended: a finished turn of the Live Activity shows how long the agent worked, which stands. Nil while
  /// the time runs.
  public var until: Date?
  /// Its computer's data is old ("last known"): shown at full contrast, never dimmed.
  public var lastKnown: Bool
  /// Only on an approval session the app knows the request of.
  public var approval: GhostexApprovalRequest?
  /// An approval session whose card in the app offers only Terminal view (the app's `answerInTerminal`): the surfaces
  /// with an approved picture of it show the "Terminal view" card in the approval card's place.
  public var answerInTerminal: Bool
  /// What became of the last answer tapped for `approval`; nil without one.
  public var answer: GhostexTappedAnswer?

  public init(
    machineId: String, sessionId: String, name: String, icon: String, tint: UInt32, project: String,
    computer: String?, status: GhostexSessionStatus, since: Date?, until: Date? = nil, lastKnown: Bool = false,
    approval: GhostexApprovalRequest? = nil, answerInTerminal: Bool = false, answer: GhostexTappedAnswer? = nil
  ) {
    self.answer = answer
    self.machineId = machineId
    self.sessionId = sessionId
    self.name = name
    self.icon = icon
    self.tint = tint
    self.project = project
    self.computer = computer
    self.status = status
    self.since = since
    self.until = until
    self.lastKnown = lastKnown
    self.approval = approval
    self.answerInTerminal = answerInTerminal
  }

  /// The project line (`where` in the set): the computer leads when several show, "last known" for an old computer.
  public var whereText: String {
    let base = computer.map { "\($0) · \(project)" } ?? project
    return lastKnown ? "\(base) · last known" : base
  }

  /// A live approval card is offered for it (approval with text and exact buttons).
  public var hasLiveCard: Bool { status == .approval && approval?.offersButtons == true }

  /// A "Terminal view" card is offered for it: an approval the app's card answers only in the terminal, with a session
  /// link to open (never beside a request of its own).
  public var hasTerminalCard: Bool { status == .approval && answerInTerminal && approval == nil && sessionLink != nil }

  /// Unreserved URL characters (RFC 3986); everything else in an id is percent-encoded.
  private static let unreserved = CharacterSet(
    charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

  /// `ghostex://session?machineId=…&sessionId=…`; nil without both ids.
  private var sessionLink: String? {
    guard
      !machineId.isEmpty, !sessionId.isEmpty,
      let machine = machineId.addingPercentEncoding(withAllowedCharacters: Self.unreserved),
      let session = sessionId.addingPercentEncoding(withAllowedCharacters: Self.unreserved)
    else { return nil }
    return "ghostex://session?machineId=\(machine)&sessionId=\(session)"
  }

  /// The app's session link, as the Live Activity rows have used it (`deepLinkHandler.ts`).
  public var deepLink: URL? {
    guard let link = sessionLink else { return nil }
    return URL(string: link + (status == .question ? "&view=question" : ""))
  }

  /// The "Terminal view" button's link: the session in its terminal, kept as its view from then on (`view=terminal`).
  public var terminalLink: URL? { sessionLink.flatMap { URL(string: $0 + "&view=terminal") } }
}

public struct GhostexBoardUsageBar: Hashable, Sendable {
  public var label: String
  public var usedPercent: Double
  public var resetsAt: Date?

  public init(label: String, usedPercent: Double, resetsAt: Date?) {
    self.label = label
    self.usedPercent = min(100, max(0, usedPercent))
    self.resetsAt = resetsAt
  }
}

/// A computer whose data is older than the stale interval: the footer names it.
public struct GhostexStaleComputer: Hashable, Sendable {
  public var name: String
  public var readAt: Date

  public init(name: String, readAt: Date) {
    self.name = name
    self.readAt = readAt
  }
}

/// Everything a surface shows.
public struct GhostexBoard: Hashable, Sendable {
  /// Active sessions in urgency order, the longest in its state first; then idle sessions, the longest idle first.
  public var sessions: [GhostexBoardSession]
  /// Every counted session per active state, also those without a row (a computer that sends no time). A session that
  /// finished longer ago than 2 minutes is not counted.
  public var counts: [GhostexSessionStatus: Int]
  /// The data time: when the oldest summary behind the board was read, without those of `staleComputers`.
  public var dataTime: Date
  /// The whole board is past its stale time.
  public var isStale: Bool
  /// The computers whose data is old while others are current.
  public var staleComputers: [GhostexStaleComputer]
  public var usageBars: [GhostexBoardUsageBar]
  /// Counted sessions the content carries no row for (the Live Activity's `moreCount`: rows cut for the 4 KB limit, or
  /// a session without the time its row needs). A surface that pages says "+N more" on its last page, so neither its
  /// pages nor its rows drop a session silently. The widgets' snapshot carries every session with a row: 0 there.
  public var moreCount: Int

  public init(
    sessions: [GhostexBoardSession], counts: [GhostexSessionStatus: Int], dataTime: Date, isStale: Bool,
    staleComputers: [GhostexStaleComputer] = [], usageBars: [GhostexBoardUsageBar] = [], moreCount: Int
  ) {
    self.sessions = Self.ordered(sessions)
    self.counts = counts
    self.dataTime = dataTime
    self.isStale = isStale
    self.staleComputers = staleComputers
    self.usageBars = usageBars
    self.moreCount = max(0, moreCount)
  }

  /// The set's order: state rank, then the earliest `since` first, of a finished session whose time is its work the
  /// earliest finish (`until`); a session without a time after the timed ones of its state.
  public static func ordered(_ sessions: [GhostexBoardSession]) -> [GhostexBoardSession] {
    sessions.enumerated().sorted { lhs, rhs in
      if lhs.element.status.rank != rhs.element.status.rank { return lhs.element.status.rank < rhs.element.status.rank }
      switch (lhs.element.until ?? lhs.element.since, rhs.element.until ?? rhs.element.since) {
      case let (left?, right?) where left != right: return left < right
      case (.some, nil): return true
      case (nil, .some): return false
      default: return lhs.offset < rhs.offset
      }
    }.map(\.element)
  }

  public var active: [GhostexBoardSession] { sessions.filter { $0.status.isActive } }
  public var idle: [GhostexBoardSession] { sessions.filter { !$0.status.isActive } }

  /// The dots with a number above zero, in urgency order.
  public var countList: [GhostexCountGroup] {
    GhostexSessionStatus.urgencyOrder.compactMap { dot in
      let parts = dot.statesOfDot.compactMap { status -> GhostexCountGroup.Part? in
        let count = counts[status] ?? 0
        return count > 0 ? .init(status: status, count: count) : nil
      }
      return parts.isEmpty ? nil : GhostexCountGroup(status: dot, parts: parts)
    }
  }

  /// Something shown is old: the whole board, or the data of some computers. The footer then says when it was read.
  public var showsOldData: Bool { isStale || !staleComputers.isEmpty }

  /// An approval session shows whose Approve/Deny the app can offer (request, text and exact buttons from its own data)
  /// and whose computer's data is current.
  public var hasAnswerableApproval: Bool { active.contains { !$0.lastKnown && $0.hasLiveCard } }

  /// An approval session shows whose request the app cannot answer here: known only from a push (no request or no
  /// text in the app) or not answerable with exact buttons. Its Approve/Deny pause until the app has it (a lasting
  /// rule), which the footer says as the set's "Approvals paused", without a data time.
  public var hasHeldApproval: Bool { active.contains { $0.status == .approval && !$0.hasLiveCard } }

  /// The footer of an old board: "Updated 10:42" with the oldest read, or "Laptop: Updated 10:24" when only some
  /// computers are old.
  public var staleFooter: (host: String?, time: Date)? {
    if isStale { return (nil, staleComputers.map(\.readAt).reduce(dataTime, min)) }
    if staleComputers.count == 1, let only = staleComputers.first { return (only.name, only.readAt) }
    if staleComputers.count > 1 {
      let names = staleComputers.map(\.name).sorted().joined(separator: ", ")
      return (names, staleComputers.map(\.readAt).min() ?? dataTime)
    }
    return nil
  }
}

// MARK: - Places

/// Names one approval card: the session, the request and the command it shows. A "Terminal view" card has no request of
/// its own, so `requestId` and `command` are nil there.
public struct GhostexCardKey: Codable, Hashable, Sendable {
  public var machineId: String
  public var sessionId: String
  public var requestId: String?
  /// `GhostexApprovalRequest.fingerprint`.
  public var command: String?

  public init(machineId: String, sessionId: String, requestId: String?, command: String?) {
    self.machineId = machineId
    self.sessionId = sessionId
    self.requestId = requestId
    self.command = command
  }

  public init(_ session: GhostexBoardSession) {
    self.init(
      machineId: session.machineId, sessionId: session.sessionId, requestId: session.approval?.requestId,
      command: session.approval?.fingerprint)
  }

  /// The same request, whatever command it shows now.
  func isSameRequest(as other: Self) -> Bool {
    machineId == other.machineId && sessionId == other.sessionId && requestId == other.requestId
  }
}

/// Where the pager stands: on a part of one approval's command, on a page of the list, or, with neither, at the start
/// (the first page, whatever it shows then). It names the approval instead of counting pages, so a session that comes
/// or goes does not move it to another approval. Kept per widget size in `GhostexPagerStore`, for the Live Activity in
/// its content state (`GhostexActivityPlace`, same keys).
public struct GhostexPlace: Codable, Hashable, Sendable {
  public var card: GhostexCardKey?
  /// With a card the part of its command, without one the list page; both from 0.
  public var index: Int?

  public init(card: GhostexCardKey?, index: Int?) {
    self.card = card
    self.index = index
  }

  public static let start = GhostexPlace(card: nil, index: nil)
  public static func card(_ key: GhostexCardKey, part: Int = 0) -> Self { GhostexPlace(card: key, index: part) }
  public static func list(_ page: Int) -> Self { GhostexPlace(card: nil, index: page) }

  /// The place as an intent carries it.
  public var text: String {
    get throws { String(decoding: try JSONEncoder().encode(self), as: UTF8.self) }
  }

  public init(text: String) throws {
    self = try JSONDecoder().decode(Self.self, from: Data(text.utf8))
  }

  /// This place while `sessions` still have its approval with the same command, else the start: a tap never opens
  /// another approval, or another command, than the one its card named.
  public func ifCurrent(in sessions: [GhostexBoardSession]) -> Self {
    guard let card else { return self }
    return sessions.contains { $0.status == .approval && GhostexCardKey($0) == card } ? self : .start
  }
}

/// A surface's `‹ ›`: the label before them and where each leads; nil is an arrow that leads nowhere.
public struct GhostexPager: Hashable, Sendable {
  public struct Step: Hashable, Sendable {
    public let place: GhostexPlace
    /// What VoiceOver reads for the arrow.
    public let spoken: String
  }

  /// "1/3" counts the approvals, or the pages while there are none; "List" and "List 1/2" are the pages after the
  /// approvals. Nil on a later part of the only approval, where ‹ leads back to part 1.
  public let label: String?
  public let spokenLabel: String?
  public let previous: Step?
  public let next: Step?
}

/// The button that reads on in a long command.
public struct GhostexReadOn: Hashable, Sendable {
  public let place: GhostexPlace
  /// Beside Deny and Approve, naming where it leads.
  public let title: String
  /// In the small widget, beside the session's name, where it also says which part shows.
  public let badge: String
  /// What VoiceOver reads for it.
  public let spoken: String
}

// MARK: - Pages

/// What one page of a surface shows.
public enum GhostexBoardPage: Hashable, Sendable {
  /// Nothing is counted: the set's "No agent is working or waiting." with the idle rows the surface shows. A board that
  /// counts sessions without a row for them (ids the app cannot open) gets a list page with its counts instead.
  case empty(idle: [GhostexBoardSession])
  /// An open approval card; `part` of `parts` of its command (Deny and Approve on every part, for the whole command).
  /// `below`: the sessions under it, on the large widget alone. Elsewhere none stands under the buttons, where a tap
  /// meant for it could answer instead.
  case approval(GhostexBoardSession, index: Int, of: Int, part: Int, parts: Int, below: [GhostexBoardSession])
  /// Rows: active sessions, then idle fill.
  case rows(active: [GhostexBoardSession], idle: [GhostexBoardSession])

  /// Which part of a long command the card shows; the pager's label says which approval it is.
  public var positionLabel: String? {
    guard case let .approval(_, _, _, part, parts, _) = self, parts > 1 else { return nil }
    return "Part \(part + 1)/\(parts)"
  }

  /// Reading on in a long command: to its next part, from the last back to part 1; nil on a command of one part.
  public var readOn: GhostexReadOn? {
    guard case let .approval(session, _, _, part, parts, _) = self, parts > 1 else { return nil }
    let key = GhostexCardKey(session)
    guard part + 1 < parts else {
      return GhostexReadOn(
        place: .card(key), title: "‹ Part 1", badge: "‹ Part \(parts)/\(parts)", spoken: "First part")
    }
    return GhostexReadOn(
      place: .card(key, part: part + 1), title: "See part \(part + 2)/\(parts) ›", badge: "Part \(part + 1)/\(parts) ›",
      spoken: "Next part")
  }
}

/// The surfaces of the set.
public enum GhostexSurface: Hashable, Sendable {
  case small
  case medium
  case large(usage: Bool)
  /// The Lock Screen card; `locked`: a locked phone shows no command text and no buttons.
  case lock(locked: Bool)
  /// The expanded Dynamic Island, regular iPhone (364 pt) or iPhone Duo (364 / 371 pt).
  case expanded
  case duoExpanded

  var isLiveActivity: Bool {
    switch self {
    case .small, .medium, .large: return false
    case .lock, .expanded, .duoExpanded: return true
    }
  }
}

/// A surface's pages and the header rules that go with them.
public struct GhostexBoardPlan: Hashable, Sendable {
  public let surface: GhostexSurface
  /// One page per approval card, the one shown on its part, then the list pages.
  public let pages: [GhostexBoardPage]
  /// The page shown.
  public let index: Int
  /// Nil while there is nowhere to go.
  public let pager: GhostexPager?
  /// Whether the surface can run its controls (pager, Approve/Deny): interactive widgets and Live Activities need iOS 17.
  /// Without them nothing tappable is drawn, every approval is a "Needs you" row and only the first page shows.
  public let controls: Bool
  /// "+N more" on this page: on the last page the board's `moreCount`, without controls also every session on the pages
  /// that cannot be reached; 0 on every other page.
  public let moreCount: Int

  public var page: GhostexBoardPage { pages[index] }

  /// `place`: where the pager was left; a place that is gone shows the first page.
  /// `parts(text)`: the command as drawn (`shownText`) split into the parts the surface's text area holds (one part when it fits).
  /// `terminalCards`: the surface shows the "Terminal view" card (an approved picture of it exists for the surface as
  /// drawn); without it such an approval stays a "Needs you" row, as before.
  /// `rowsBelow(session)`: how many whole rows the large widget has room for under that approval's card.
  /// `smallRows`: the small widget's rows on an only page, and on each of several.
  public init(
    board: GhostexBoard, surface: GhostexSurface, place: GhostexPlace, controls: Bool, terminalCards: Bool = false,
    parts: (String) -> Int = { _ in 1 }, rowsBelow: (GhostexBoardSession) -> Int = { _ in .max },
    smallRows: (only: Int, paged: Int) = (4, 3)
  ) {
    self.surface = surface
    self.controls = controls
    var pages = Self.pages(
      board: board, surface: surface, controls: controls, terminalCards: terminalCards, parts: parts,
      rowsBelow: rowsBelow, smallRows: smallRows)
    // The sessions without a row are named on a list page: after the last card when no list page follows it.
    if board.moreCount > 0, case .approval? = pages.last { pages.append(.rows(active: [], idle: [])) }
    var more = board.moreCount
    // Without controls no tap reaches a later page: the first shows alone, without X/N, and "+N more" counts the
    // sessions of the pages it cannot reach with the board's own.
    if !controls, pages.count > 1 {
      more += pages.dropFirst().reduce(0) { count, page in
        switch page {
        case .approval: return count + 1
        case let .rows(active, idle): return count + active.count + idle.count
        case let .empty(idle): return count + idle.count
        }
      }
      pages = [pages[0]]
    }
    index = Self.show(place, in: &pages, surface: surface)
    self.pages = pages
    pager = Self.pager(pages, at: index, surface: surface)
    moreCount = index == pages.count - 1 ? more : 0
  }

  /// The page `place` names, with its approval put on the named part. An approval that is gone, or a list that is,
  /// shows the first page; a part or list page past the end the last there is. The same request with another command
  /// starts over at part 1: in the widget on that approval, in the Live Activity on the first page, as after every
  /// change there (`GhostexActivityWrites.content`).
  private static func show(_ place: GhostexPlace, in pages: inout [GhostexBoardPage], surface: GhostexSurface) -> Int {
    let cards = pages.prefix { if case .approval = $0 { true } else { false } }.count
    guard let key = place.card else {
      guard let listPage = place.index, cards < pages.count else { return 0 }
      return cards + min(max(0, listPage), pages.count - cards - 1)
    }
    for index in 0..<cards {
      guard case let .approval(session, offset, count, _, parts, below) = pages[index] else { continue }
      let shown = GhostexCardKey(session)
      guard shown.isSameRequest(as: key) else { continue }
      guard shown == key else { return surface.isLiveActivity ? 0 : index }
      let part = min(max(0, place.index ?? 0), parts - 1)
      pages[index] = .approval(session, index: offset, of: count, part: part, parts: parts, below: below)
      return index
    }
    return 0
  }

  /// The pager of every page, also the one a later part of the only approval has: a header fitted to all of them stays
  /// the same from page to page.
  public var everyPager: [GhostexPager] {
    var pages = pages
    if pages.count == 1, case let .approval(session, index, count, _, parts, below) = pages[0], parts > 1 {
      pages[0] = .approval(session, index: index, of: count, part: 1, parts: parts, below: below)
    }
    return pages.indices.compactMap { Self.pager(pages, at: $0, surface: surface) }
  }

  /// ‹ and › step from approval to approval and then through the list. From a later part of a command ‹ leads to its
  /// part 1 first; from the list it leads to the last approval. An approval reached this way starts at part 1.
  private static func pager(_ pages: [GhostexBoardPage], at index: Int, surface: GhostexSurface) -> GhostexPager? {
    let keys = pages.compactMap { page -> GhostexCardKey? in
      if case let .approval(session, _, _, _, _, _) = page { return GhostexCardKey(session) } else { return nil }
    }
    guard !keys.isEmpty else {
      guard pages.count > 1 else { return nil }
      return GhostexPager(
        label: "\(index + 1)/\(pages.count)", spokenLabel: "Page \(index + 1) of \(pages.count)",
        // Back on the first page the pager stands at the start again, so an approval that comes later is shown.
        previous: index > 0 ? .init(place: index == 1 ? .start : .list(index - 1), spoken: "Previous page") : nil,
        next: index + 1 < pages.count ? .init(place: .list(index + 1), spoken: "Next page") : nil)
    }
    let lists = pages.count - keys.count
    if case let .approval(_, _, _, part, _, _) = pages[index] {
      let first = GhostexPager.Step(place: .card(keys[index]), spoken: "First part")
      if pages.count == 1 {
        return part > 0 ? GhostexPager(label: nil, spokenLabel: nil, previous: first, next: nil) : nil
      }
      let next: GhostexPager.Step?
      if index + 1 < keys.count {
        next = .init(place: .card(keys[index + 1]), spoken: "Next approval")
      } else {
        next = lists > 0 ? .init(place: .list(0), spoken: "Show list") : nil
      }
      return GhostexPager(
        label: "\(index + 1)/\(keys.count)", spokenLabel: "Approval \(index + 1) of \(keys.count)",
        previous: part > 0
          ? first : (index > 0 ? .init(place: .card(keys[index - 1]), spoken: "Previous approval") : nil),
        next: next)
    }
    let list = index - keys.count
    return GhostexPager(
      // The small header has no room for the page.
      label: lists > 1 && surface != .small ? "List \(list + 1)/\(lists)" : "List",
      spokenLabel: lists > 1 ? "List, page \(list + 1) of \(lists)" : "List",
      previous: list > 0
        ? .init(place: .list(list - 1), spoken: "Previous page")
        : .init(place: .card(keys[keys.count - 1]), spoken: "Last approval"),
      next: list + 1 < lists ? .init(place: .list(list + 1), spoken: "Next page") : nil)
  }

  // swiftlint:disable:next cyclomatic_complexity function_body_length
  static func pages(
    board: GhostexBoard, surface: GhostexSurface, controls: Bool, terminalCards: Bool, parts: (String) -> Int,
    rowsBelow: (GhostexBoardSession) -> Int, smallRows: (only: Int, paged: Int)
  ) -> [GhostexBoardPage] {
    let active = board.active
    let idle = board.idle
    // A card is offered only for an approval the app can answer (text known, exact buttons) on fresh data of its own
    // computer, on a surface that can run its buttons; any other approval stays a row with its own dot (the set's paused
    // pattern), so a computer that sleeps pauses only its own. The "Terminal view" card stands in the same place under
    // the same conditions, where the surface shows it.
    let liveAllowed: Bool
    switch surface {
    case .lock(let locked): liveAllowed = controls && !locked && !board.isStale
    default: liveAllowed = controls && !board.isStale
    }
    let cards = active.filter {
      liveAllowed && !$0.lastKnown && ($0.hasLiveCard || (terminalCards && $0.hasTerminalCard))
    }
    let rest = active.filter { session in !cards.contains(session) }
    // Sessions are counted that have no row (ids the app cannot open): the widgets keep their counts, never "No agent".
    let counted = !board.countList.isEmpty

    func chunks<T>(_ items: [T], _ size: Int) -> [[T]] {
      stride(from: 0, to: items.count, by: size).map { Array(items[$0..<min($0 + size, items.count)]) }
    }
    func cardPages(below: (Int) -> [GhostexBoardSession] = { _ in [] }) -> [GhostexBoardPage] {
      cards.enumerated().map { offset, card in
        let count = partCount(card)
        return .approval(
          card, index: offset, of: cards.count, part: 0, parts: count, below: count > 1 ? [] : below(offset))
      }
    }
    func partCount(_ card: GhostexBoardSession) -> Int { max(1, card.approval?.shownText.map(parts) ?? 1) }
    func after(_ offset: Int) -> [GhostexBoardSession] { Array(cards.dropFirst(offset + 1)) + rest }

    switch surface {
    case .small:
      if active.isEmpty { return [counted ? .rows(active: [], idle: []) : .empty(idle: [])] }
      if !cards.isEmpty { return cardPages() + chunks(rest, smallRows.paged).map { .rows(active: $0, idle: []) } }
      if active.count == 1 { return [.rows(active: active, idle: Array(idle.prefix(smallRows.only - 1)))] }
      if active.count <= smallRows.only { return [.rows(active: active, idle: [])] }
      return chunks(active, smallRows.paged).map { .rows(active: $0, idle: []) }

    case .medium:
      if active.isEmpty {
        if idle.isEmpty { return [counted ? .rows(active: [], idle: []) : .empty(idle: [])] }
        return chunks(idle, 3).map { .empty(idle: $0) }
      }
      if !cards.isEmpty { return cardPages() + chunks(rest, 3).map { .rows(active: $0, idle: []) } }
      let pages = chunks(active, 3)
      return pages.map { shown in
        .rows(active: shown, idle: pages.count == 1 ? Array(idle.prefix(3 - shown.count)) : [])
      }

    case .large(let usage):
      if active.isEmpty {
        if idle.isEmpty { return [counted ? .rows(active: [], idle: []) : .empty(idle: [])] }
        return [.empty(idle: Array(idle.prefix(usage ? 5 : 7)))]
      }
      if !cards.isEmpty {
        // Only as many as stand there whole; the others are on the list behind ›.
        func belowCap(_ card: GhostexBoardSession) -> Int { min(usage ? 2 : 5, rowsBelow(card)) }
        let perList = usage ? 5 : 8
        let listPages: [[GhostexBoardSession]]
        // Every other session stands under the one short command; under a long one nothing does, so the list follows.
        if cards.count == 1 && partCount(cards[0]) == 1 && rest.count <= belowCap(cards[0]) {
          listPages = []
        } else {
          listPages = chunks(rest, perList)
        }
        let cardsPart = cardPages(below: { offset in Array(after(offset).prefix(belowCap(cards[offset]))) })
        let withFill = cardsPart.map { page -> GhostexBoardPage in
          guard case let .approval(card, index, count, part, parts, below) = page, parts == 1 else { return page }
          // Idle rows fill the card page only when nothing active is hidden.
          let hidden = active.count - 1 - below.count > 0
          let fill = hidden ? [] : Array(idle.prefix(max(0, min(4, belowCap(card)) - below.count)))
          return .approval(card, index: index, of: count, part: part, parts: parts, below: below + fill)
        }
        return withFill + listPages.map { .rows(active: $0, idle: []) }
      }
      let perPage = usage ? 5 : 8
      let pages = chunks(active, perPage)
      return pages.map { shown in
        .rows(active: shown, idle: pages.count == 1 ? Array(idle.prefix(max(0, (usage ? 4 : 6) - shown.count))) : [])
      }

    case .lock:
      if !cards.isEmpty { return cardPages() + chunks(rest, 4).map { .rows(active: $0, idle: []) } }
      if active.isEmpty { return [.empty(idle: [])] }
      return chunks(active, 4).map { .rows(active: $0, idle: []) }

    case .expanded, .duoExpanded:
      if active.isEmpty { return [.empty(idle: [])] }
      if !cards.isEmpty { return cardPages() + chunks(rest, 3).map { .rows(active: $0, idle: []) } }
      return chunks(active, 3).map { .rows(active: $0, idle: []) }
    }
  }
}

// MARK: - A widget's times

/// When a widget is drawn again without new data. Its times ("11m", "Resets 2h 18m") run for an hour after the last
/// drawing and then stand still. Where iOS counts them on by itself (iOS 18, `counting`), an entry is needed only where
/// something else changes: iOS draws every entry of a timeline in advance, for one size after the other, so an entry
/// per minute makes new data appear seconds later.
public enum GhostexWidgetTimes {
  public static let span: TimeInterval = 3600

  /// The entries after `now`: `marks` (whatever else changes at a known time), each reset, and for the times themselves
  /// either each minute of the hour or, counted by iOS, where a time since `starts` gets longer than its room and where a
  /// countdown reaches its last day (its units change) and its last minute, and the end of the hour.
  public static func entries(after now: Date, marks: [Date], starts: [Date], resets: [Date], counting: Bool) -> [Date] {
    let end = now.addingTimeInterval(span)
    let own: [Date]
    if counting {
      let longer = starts.flatMap { start in lengths.map { start.addingTimeInterval(TimeInterval($0.from * 60)) } }
      let last = resets.flatMap { reset in [86400, 60].map { reset.addingTimeInterval(-$0) } }
      own = (longer + last).filter { $0 < end } + [end]
    } else {
      own = (1...60).map { now.addingTimeInterval(TimeInterval($0) * 60) }
    }
    return Array(Set((marks + resets + own).filter { $0 > now })).sorted()
  }

  /// Whether iOS counts the times of the entry at `date` on, in a timeline drawn at `now`.
  public static func counts(at date: Date, from now: Date, counting: Bool) -> Bool {
    counting && date < now.addingTimeInterval(span)
  }

  /// The longest text a time of `minutes` becomes before an entry gives it more room.
  public static func widest(minutes: Int) -> String {
    lengths.last { minutes >= $0.from }?.text ?? "59m"
  }

  /// From how many minutes on a time needs the room of `text`.
  private static let lengths: [(from: Int, text: String)] = [(60, "9h 59m"), (600, "99h 59m"), (6000, "999h 59m")]
}

// MARK: - Header rules

/// The approved design's header rules: words ("3 Needs you") while they fit the header's room, numbers only otherwise;
/// the same calibrated advance widths as the design's pictures were drawn with, so the choice is the approved one for
/// every case.
public enum GhostexHeaderFit {
  /// Calibrated advance width of SF Pro Text at `size`.
  public static func textWidth(_ text: String, size: Double, bold: Bool) -> Double {
    text.reduce(0) { width, character in
      let factor: Double
      if character.isNumber && character.isASCII {
        factor = 0.60
      } else if character == " " {
        factor = 0.27
      } else if character == "·" || character == "." {
        factor = 0.30
      } else {
        factor = bold ? 0.54 : 0.50
      }
      return width + factor * size
    }
  }

  /// All counts as "● N Word" fit `maxWidth` in one line.
  public static func wordsFit(_ counts: [GhostexCountGroup], maxWidth: Double, fontSize: Double) -> Bool {
    let dot = fontSize < 11 ? 5.5 : 7.0
    let perDot = dot + 2.5
    var width = counts.reduce(0) { $0 + perDot + textWidth($1.text, size: fontSize, bold: true) }
    width += 0.9 * fontSize * Double(max(0, counts.count - 1))
    return width <= maxWidth
  }

  /// Where the expanded island shows its counts.
  public enum IslandCounts: Hashable, Sendable {
    /// Beside the mark, the numbers alone, `gap` pt apart.
    case numbers(gap: Double)
    /// Beside the mark, with their words or, where these do not fit, without.
    case besideMark(words: Bool)
    /// On a line of their own below the camera.
    case ownLine
    /// Nowhere: only on a two-line card whose numbers do not fit beside the mark.
    case hidden
  }

  /// The place of the counts on the expanded island. `twoLineCard`: its page is the card of a command of two lines or of
  /// several parts, which leaves them no line of their own. `singleRow`: its page is the list of one session and there
  /// is no card.
  ///
  /// CDXC:LiveActivity 2026-12-22 DECISION: A two-line card whose numbers do not fit beside the mark (five states, or four
  /// with a two-digit number) shows no counts, the one exception to showing all of them: the start and the end of the
  /// command are read before answering, and a line for the counts would make the card higher than the island. Lists keep
  /// them.
  public static func islandCounts(
    _ counts: [GhostexCountGroup], twoLineCard: Bool, singleRow: Bool
  ) -> IslandCounts {
    if twoLineCard { return gapBesideMark(counts).map { .numbers(gap: $0) } ?? .hidden }
    let words = wordsFit(counts, maxWidth: 96, fontSize: 11)
    return counts.count <= 2 && (words || singleRow) ? .besideMark(words: words) : .ownLine
  }

  /// The gap between the numbers when they stand beside the expanded island's mark, on a card with two command lines: 6 pt,
  /// 4 pt where only that fits, nil where they do not fit there. `room`: free beside the mark on the narrowest island
  /// (364 pt).
  static func gapBesideMark(
    _ counts: [GhostexCountGroup], room: Double = 82, fontSize: Double = 11
  ) -> Double? {
    let groups = counts.reduce(0) { $0 + 10 + textWidth("\($1.count)", size: fontSize, bold: true) }
    return [6.0, 4.0].first { groups + $0 * Double(max(0, counts.count - 1)) <= room }
  }

  /// Whether a Lock Screen row keeps its project beside the name. The app's preview of the card draws by the same rule
  /// (`src/screens/settings/LiveActivityPreview.tsx`).
  public static func lockProjectFits(
    name: String, project: String, status: GhostexSessionStatus, extraRight: Double, rowWidth: Double
  ) -> Bool {
    guard !project.isEmpty, status != .idle else { return false }
    let stateWidth: [GhostexSessionStatus: Double] = [
      .approval: 78, .question: 100, .error: 48, .finished: 64, .waiting: 60, .working: 64,
    ]
    let room = rowWidth - 18 - 6 - (stateWidth[status] ?? 64) - 6 - 28 - 10 - extraRight
    return textWidth(name, size: 14.5, bold: true) + 8 + textWidth(project, size: 12.5, bold: false) <= room
  }
}
