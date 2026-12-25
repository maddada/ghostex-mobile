import Foundation

/// The widget snapshot of format version 2, as the app wrote it before version 3 (`GhostexBoardSnapshot`). Kept so a
/// file written by the previous app version still draws after an update, until the app's next refresh writes version
/// 3. It carries agent identity, tint, project, state (working or waiting) and times, no session ids and no request.
/// Any other version, a missing or an unreadable file, and an agent in a state other than working or waiting read as
/// nil: the widget then shows its empty state, never placeholder values.
///
/// Compiled into the widget extension next to the Live Activity's `Shared/` files, whose counts and ISO time parsing
/// (`ActivityTime`, which takes the app's milliseconds) it reuses.
struct GhostexWidgetSnapshot: Decodable, Hashable {
  static let version = 2

  /// What the widgets count and list: finished agents are in neither, so a snapshot has no third state.
  enum State: String, Decodable, Hashable {
    case working
    case waiting
  }

  struct Agent: Decodable, Hashable {
    let agentName: String
    /// Resolved artwork identity and packed RGB tint from the app, never inferred from the display name.
    let agentIcon: String
    let agentTint: UInt32
    let project: String
    let state: State
    /// Working: since the stint began; waiting: since the agent waits.
    let sinceAt: Date

    private enum CodingKeys: String, CodingKey { case agentName, agentIcon, agentTint, project, state, sinceAt }

    init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      agentName = try container.decode(String.self, forKey: .agentName)
      agentIcon = try container.decode(String.self, forKey: .agentIcon)
      agentTint = try container.decode(UInt32.self, forKey: .agentTint)
      project = try container.decode(String.self, forKey: .project)
      state = try container.decode(State.self, forKey: .state)
      sinceAt = try ActivityTime.decode(container, .sinceAt)
    }
  }

  struct UsageBar: Decodable, Hashable {
    let label: String
    /// 0 to 100.
    let usedPercent: Double
    let resetsAt: Date?

    private enum CodingKeys: String, CodingKey { case label, usedPercent, resetsAt }

    init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      label = try container.decode(String.self, forKey: .label)
      usedPercent = min(100, max(0, try container.decode(Double.self, forKey: .usedPercent)))
      resetsAt = try ActivityTime.decodeIfPresent(container, .resetsAt)
    }

    /// As the usage pane writes it: the rounded percent.
    var percentText: String { "\(Int(usedPercent.rounded()))%" }
  }

  /// The data time: when the oldest summary behind the snapshot was read.
  let writtenAt: Date
  let counts: GhostexActivityCounts
  /// An agent waits for the user.
  let attention: Bool
  /// Waiting first, at most eight.
  let agents: [Agent]
  /// Empty without usage data: the large widget then shows no bars.
  let usageBars: [UsageBar]

  private enum CodingKeys: String, CodingKey { case schemaVersion, writtenAt, counts, attention, agents, usage }
  private enum UsageKeys: String, CodingKey { case bars }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let version = try container.decode(Int.self, forKey: .schemaVersion)
    guard version == Self.version else {
      throw DecodingError.dataCorruptedError(
        forKey: .schemaVersion, in: container, debugDescription: "Unknown widget snapshot version \(version)")
    }
    writtenAt = try ActivityTime.decode(container, .writtenAt)
    counts = try container.decode(GhostexActivityCounts.self, forKey: .counts)
    attention = try container.decode(Bool.self, forKey: .attention)
    agents = try container.decode([Agent].self, forKey: .agents)
    if container.contains(.usage) {
      usageBars = try container.nestedContainer(keyedBy: UsageKeys.self, forKey: .usage).decode([UsageBar].self, forKey: .bars)
    } else {
      usageBars = []
    }
  }

  /// The snapshot in `data`, or nil when there is none or it cannot be read.
  static func read(_ data: Data?) -> GhostexWidgetSnapshot? {
    data.flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
  }

  /// The shown resets still to come after `date`, in order: the timeline's later entries, at which a passed reset
  /// leaves its bar's label.
  func resets(after date: Date) -> [Date] {
    Array(Set(usageBars.compactMap(\.resetsAt).filter { $0 > date })).sorted()
  }

  /// Version 2 has no stale time; it counts as old as the Live Activity's content does (2 minutes,
  /// `STALE_AFTER_MS` in `activityController.ts`).
  static let staleAfter: TimeInterval = 120

  var staleAt: Date { writtenAt.addingTimeInterval(Self.staleAfter) }

  /// The board of a version 2 file: its working and waiting agents, without ids (a tap opens the app) and without
  /// requests (no card is offered).
  func board(at now: Date) -> GhostexBoard {
    GhostexBoard(
      sessions: agents.map { agent in
        GhostexBoardSession(
          machineId: "", sessionId: "", name: agent.agentName, icon: agent.agentIcon, tint: agent.agentTint,
          project: agent.project, computer: nil, status: agent.state == .working ? .working : .waiting,
          since: agent.sinceAt)
      },
      counts: [.working: counts.working, .waiting: counts.waiting], dataTime: writtenAt, isStale: now >= staleAt,
      usageBars: usageBars.map { GhostexBoardUsageBar(label: $0.label, usedPercent: $0.usedPercent, resetsAt: $0.resetsAt) },
      // Version 2 lists at most eight agents and names no others; the widgets show no "+N more".
      moreCount: 0)
  }
}
