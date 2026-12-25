import SwiftUI
import WidgetKit

/// The Ghostex Home Screen widget in three sizes (StandBy shows the small one): what the app last wrote into the App
/// Group (`GhostexBoardSnapshot`, version 3; a version 2 file from before an update is still drawn). The app asks for a
/// reload after each write (`GhostexWidgetsModule`), a tap on Approve or Deny asks before it sends and with its result
/// (`GhostexAnswerIntent`), and a tap on the pager reloads it (`GhostexWidgetPageIntent`), so
/// the timeline never asks for one itself; it adds an entry when the data turns old (the footer and the paused buttons
/// appear without a reload), at each shown reset, when a finished session leaves the counts and when an answer under way
/// ends without a word. The rows' "11m" and
/// "Resets 2h 18m" are counted on by iOS 18, before it by an entry each minute (`GhostexWidgetTimes`). The widget never
/// reaches the network.
struct GhostexStatusWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: GhostexWidgetStore.kind, provider: StatusProvider()) { entry in
      StatusWidgetView(entry: entry)
    }
    .configurationDisplayName("Ghostex")
    .description("Sessions that need you, wait or work, as of the app's last update.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    // The approved design's paddings are the widget's own.
    .contentMarginsDisabledIfAvailable()
  }
}

extension WidgetConfiguration {
  func contentMarginsDisabledIfAvailable() -> some WidgetConfiguration {
    if #available(iOS 17.0, *) {
      return contentMarginsDisabled()
    }
    return self
  }
}

struct StatusEntry: TimelineEntry {
  let date: Date
  /// Nil before the app wrote one, or when it cannot be read: the widget shows its empty state.
  let board: GhostexBoard?
  /// Where the widget's pager stands (`GhostexPagerStore`).
  let place: GhostexPlace
  /// iOS counts this entry's times on from its date; else they stand at it.
  var counting = false
}

struct StatusProvider: TimelineProvider {
  /// iOS counts a widget's times on by itself.
  private static var counting: Bool {
    if #available(iOS 18.0, *) { return true }
    return false
  }

  func placeholder(in context: Context) -> StatusEntry {
    StatusEntry(date: Date(), board: nil, place: .start)
  }

  func getSnapshot(in context: Context, completion: @escaping (StatusEntry) -> Void) {
    let now = Date()
    completion(StatusEntry(
      date: now, board: Self.load()?.board(now, answers: GhostexAnswerStore.entries()), place: Self.place(context.family),
      counting: Self.counting))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<StatusEntry>) -> Void) {
    let now = Date()
    let source = Self.load()
    let answers = GhostexAnswerStore.entries()
    let place = Self.place(context.family)
    let later = source?.laterDates(
      after: now, large: context.family == .systemLarge, counting: Self.counting, answers: answers)
    let entries = ([now] + (later ?? [])).map { date in
      StatusEntry(
        date: date, board: source?.board(date, answers: answers), place: place,
        counting: GhostexWidgetTimes.counts(at: date, from: now, counting: Self.counting))
    }
    completion(Timeline(entries: entries, policy: .never))
  }

  private static func place(_ family: WidgetFamily) -> GhostexPlace {
    switch family {
    case .systemMedium: return GhostexPagerStore.place(for: "medium")
    case .systemLarge: return GhostexPagerStore.place(for: "large")
    default: return GhostexPagerStore.place(for: "small")
    }
  }

  private static func load() -> WidgetSource? {
    let data = snapshotData()
    if let snapshot = GhostexBoardSnapshot.read(data) { return .current(snapshot) }
    if let snapshot = GhostexWidgetSnapshot.read(data) { return .previous(snapshot) }
    return nil
  }

  /// The snapshot file's bytes; nil before the app wrote one. A file that cannot be read is nil too (the widget shows
  /// its empty state), with a line in the log.
  private static func snapshotData() -> Data? {
    guard let url = GhostexWidgetStore.snapshotURL(), FileManager.default.fileExists(atPath: url.path) else { return nil }
    do {
      return try Data(contentsOf: url)
    } catch {
      NSLog("GhostexWidgets: the widget snapshot could not be read: %@", "\(error)")
      return nil
    }
  }
}

/// The snapshot in the App Group: this version, or the previous one an update left behind.
enum WidgetSource {
  case current(GhostexBoardSnapshot)
  case previous(GhostexWidgetSnapshot)

  /// `answers`: the tapped ones (`GhostexAnswerStore`); the previous version's data has no approval to answer.
  func board(_ now: Date, answers: [GhostexAnswerEntry]) -> GhostexBoard {
    switch self {
    case .current(let snapshot): return snapshot.board(at: now, answers: answers)
    case .previous(let snapshot): return snapshot.board(at: now)
    }
  }

  /// When an entry must be drawn again without a reload: the data turning old, each finished session leaving the counts,
  /// each shown reset, the end of an answer under way ("Sending…" turns to "No reply" also without the app), and what the
  /// times need (`GhostexWidgetTimes`). The large widget names a clock time per row ("since 10:31"), so only the other
  /// sizes have times that run in their rows.
  func laterDates(after now: Date, large: Bool, counting: Bool, answers: [GhostexAnswerEntry]) -> [Date] {
    let marks: [Date], starts: [Date], resets: [Date]
    switch self {
    case .current(let snapshot):
      marks = [snapshot.staleAt] + snapshot.sessions.compactMap(\.expiresAt)
        + answers.filter { $0.isUnderWay(at: now) }.map { Date(timeIntervalSince1970: TimeInterval($0.until)) }
      starts = snapshot.sessions.filter { $0.status.isActive }.compactMap(\.sinceAt)
      resets = snapshot.usageBars.compactMap(\.resetsAt)
    case .previous(let snapshot):
      marks = [snapshot.staleAt]
      starts = snapshot.agents.map(\.sinceAt)
      resets = snapshot.resets(after: now)
    }
    return GhostexWidgetTimes.entries(
      after: now, marks: marks, starts: large ? [] : starts, resets: resets, counting: counting)
  }
}
