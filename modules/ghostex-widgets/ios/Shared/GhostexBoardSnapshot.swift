import Foundation

/// The widget snapshot, format version 3 (`src/notifications/widgetSnapshot.ts`): the board every widget shows and
/// the requests the answer intents may answer. Written by the app into the App Group after each session refresh; the
/// widget extension reads it to draw, the app's intents read it to check a request before answering it.
///
/// Version 3 adds what the approved set shows: every state (approval, question, error, finished, waiting, working, idle), the
/// session ids a row opens, per request the id, the app's command text and whether the app's card answers it with
/// exact buttons, the time the data counts as old and the computers whose data is old. Version 2 snapshots are still
/// read by the extension (`GhostexWidgetSnapshot`); any other version is the widget's empty state.
///
/// Compiled into the app (`GhostexWidgets` pod) and the widget extension, so it has its own ISO time parsing.
public struct GhostexBoardSnapshot: Decodable, Hashable, Sendable {
  public static let version = 3

  public struct Session: Decodable, Hashable, Sendable {
    public let machineId: String
    public let sessionId: String
    public let agentName: String
    public let agentIcon: String
    public let agentTint: UInt32
    public let project: String
    public let computer: String?
    public let status: GhostexSessionStatus
    /// Absent on an active session whose computer sends no time for its state: the row shows no time.
    public let sinceAt: Date?
    /// Only on a finished session the counts hold: from then on it is taken out of them (`board(at:)`).
    public let expiresAt: Date?
    public let lastKnown: Bool
    public let approval: GhostexApprovalRequest?
    /// The app's card for this approval offers only Terminal view (`answerInTerminal`); absent counts as false.
    public let answerInTerminal: Bool

    private enum CodingKeys: String, CodingKey {
      case machineId, sessionId, agentName, agentIcon, agentTint, project, computer, status, sinceAt, lastKnown, approval
      case answerInTerminal, expiresAt
    }

    public init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      machineId = try container.decode(String.self, forKey: .machineId)
      sessionId = try container.decode(String.self, forKey: .sessionId)
      agentName = try container.decode(String.self, forKey: .agentName)
      agentIcon = try container.decode(String.self, forKey: .agentIcon)
      agentTint = try container.decode(UInt32.self, forKey: .agentTint)
      project = try container.decode(String.self, forKey: .project)
      computer = try container.decodeIfPresent(String.self, forKey: .computer).flatMap { $0.isEmpty ? nil : $0 }
      status = try container.decode(GhostexSessionStatus.self, forKey: .status)
      sinceAt = try GhostexSnapshotTime.decodeIfPresent(container, .sinceAt)
      expiresAt = status == .finished ? try GhostexSnapshotTime.decodeIfPresent(container, .expiresAt) : nil
      lastKnown = try container.decodeIfPresent(Bool.self, forKey: .lastKnown) ?? false
      // Only an approval row carries a request.
      approval = status == .approval ? try container.decodeIfPresent(GhostexApprovalRequest.self, forKey: .approval) : nil
      // Only an approval row carries the "Terminal view" mark.
      answerInTerminal =
        status == .approval ? try container.decodeIfPresent(Bool.self, forKey: .answerInTerminal) ?? false : false
    }

    public var boardSession: GhostexBoardSession {
      GhostexBoardSession(
        machineId: machineId, sessionId: sessionId, name: agentName, icon: agentIcon, tint: agentTint,
        project: project, computer: computer, status: status, since: sinceAt, lastKnown: lastKnown, approval: approval,
        answerInTerminal: answerInTerminal)
    }
  }

  public struct StaleComputer: Decodable, Hashable, Sendable {
    public let name: String
    public let readAt: Date

    private enum CodingKeys: String, CodingKey { case name, readAt }

    public init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      name = try container.decode(String.self, forKey: .name)
      readAt = try GhostexSnapshotTime.decode(container, .readAt)
    }
  }

  public struct UsageBar: Decodable, Hashable, Sendable {
    public let label: String
    public let usedPercent: Double
    public let resetsAt: Date?

    private enum CodingKeys: String, CodingKey { case label, usedPercent, resetsAt }

    public init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      label = try container.decode(String.self, forKey: .label)
      usedPercent = min(100, max(0, try container.decode(Double.self, forKey: .usedPercent)))
      resetsAt = try GhostexSnapshotTime.decodeIfPresent(container, .resetsAt)
    }
  }

  /// The data time: when the oldest summary with a session to show was read, without those of `staleComputers`.
  public let writtenAt: Date
  /// From then on all data counts as old: the footer says "Updated …" and every Approve/Deny pauses.
  public let staleAt: Date
  public let counts: [GhostexSessionStatus: Int]
  public let sessions: [Session]
  public let staleComputers: [StaleComputer]
  public let usageBars: [UsageBar]

  private enum CodingKeys: String, CodingKey {
    case schemaVersion, writtenAt, staleAt, counts, sessions, staleComputers, usage
  }
  private enum UsageKeys: String, CodingKey { case bars }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let version = try container.decode(Int.self, forKey: .schemaVersion)
    guard version == Self.version else {
      throw DecodingError.dataCorruptedError(
        forKey: .schemaVersion, in: container, debugDescription: "Not a version 3 widget snapshot: \(version)")
    }
    writtenAt = try GhostexSnapshotTime.decode(container, .writtenAt)
    staleAt = try GhostexSnapshotTime.decode(container, .staleAt)
    let rawCounts = try container.decode([String: Int].self, forKey: .counts)
    var counts: [GhostexSessionStatus: Int] = [:]
    for status in GhostexSessionStatus.allCases where status.isActive {
      counts[status] = max(0, rawCounts[status.rawValue] ?? 0)
    }
    self.counts = counts
    sessions = try container.decode([Session].self, forKey: .sessions)
    staleComputers = try container.decodeIfPresent([StaleComputer].self, forKey: .staleComputers) ?? []
    if container.contains(.usage) {
      usageBars = try container.nestedContainer(keyedBy: UsageKeys.self, forKey: .usage).decode([UsageBar].self, forKey: .bars)
    } else {
      usageBars = []
    }
  }

  /// The snapshot in `data`, or nil when there is none or it is not a version 3 snapshot (an older app's version 2 is
  /// read by the extension's `GhostexWidgetSnapshot`). A version 3 snapshot that cannot be decoded is nil as well,
  /// with a line in the log: the widget then shows its empty state and the intents answer nothing.
  public static func read(_ data: Data?) -> GhostexBoardSnapshot? {
    guard let data else { return nil }
    do {
      return try JSONDecoder().decode(Self.self, from: data)
    } catch {
      if !isOtherVersion(data) { NSLog("GhostexWidgets: the widget snapshot could not be decoded: %@", "\(error)") }
      return nil
    }
  }

  private struct VersionOnly: Decodable { let schemaVersion: Int }

  /// The data names a snapshot version other than this one; false when no version can be read from it.
  private static func isOtherVersion(_ data: Data) -> Bool {
    do {
      return try JSONDecoder().decode(VersionOnly.self, from: data).schemaVersion != version
    } catch {
      return false
    }
  }

  /// The board at `now`: a finished session past its `expiresAt` keeps its row and leaves the counts, also when no new
  /// data came. `answers`: the tapped ones; each shows on the approval it is for.
  public func board(at now: Date, answers: [GhostexAnswerEntry] = []) -> GhostexBoard {
    var counts = counts
    let expired = sessions.compactMap(\.expiresAt).filter { $0 <= now }.count
    counts[.finished] = max(0, (counts[.finished] ?? 0) - expired)
    return GhostexBoard(
      sessions: sessions.map { $0.boardSession.answered(answers, at: now) }, counts: counts, dataTime: writtenAt,
      isStale: now >= staleAt,
      staleComputers: staleComputers.map { GhostexStaleComputer(name: $0.name, readAt: $0.readAt) },
      usageBars: usageBars.map { GhostexBoardUsageBar(label: $0.label, usedPercent: $0.usedPercent, resetsAt: $0.resetsAt) },
      // The app writes every session with a row (`widgetSnapshot.ts`): the pager reaches each one.
      moreCount: 0)
  }

  /// The approval session that carries `requestId` for exactly that computer and session, if the data still has it.
  public func approval(requestId: String, machineId: String, sessionId: String) -> Session? {
    sessions.first {
      $0.status == .approval && $0.approval?.requestId == requestId && $0.machineId == machineId
        && $0.sessionId == sessionId
    }
  }
}

/// ISO 8601 times as the app writes them (`toISOString`, with milliseconds); whole seconds are read too.
enum GhostexSnapshotTime {
  private static let withFraction: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()
  private static let withoutFraction = ISO8601DateFormatter()

  static func parse(_ text: String) -> Date? {
    withFraction.date(from: text) ?? withoutFraction.date(from: text)
  }

  static func decode<Key: CodingKey>(_ container: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
    let text = try container.decode(String.self, forKey: key)
    guard let date = parse(text) else {
      throw DecodingError.dataCorruptedError(forKey: key, in: container, debugDescription: "Not an ISO 8601 time: \(text)")
    }
    return date
  }

  static func decodeIfPresent<Key: CodingKey>(_ container: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date? {
    guard container.contains(key) else { return nil }
    return try decode(container, key)
  }
}
