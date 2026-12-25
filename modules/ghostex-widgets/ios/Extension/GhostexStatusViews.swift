import SwiftUI
import WidgetKit

// The Home Screen widgets of the approved design: small (170 × 170 and 158 × 158 pt), medium
// (364 × 170, 338 × 158) and large (364 × 382, 338 × 354), dark, light and tinted. One header everywhere: the Ghostex
// mark and a dot with a neutral number per active state, and the closed `X/N [‹][›]` pager flush right on the same
// axis. Open approvals come first as cards with Deny / Approve (≥ 44 pt), then the other sessions; old data pauses
// the buttons of its computer and says "Updated … · Approvals paused". Every value is the
// approved design's ("the set" below).

/// Which widget the entry is drawn in.
struct WidgetFrame {
  let family: WidgetFamily
  let size: CGSize

  var familyKey: String {
    switch family {
    case .systemMedium: return "medium"
    case .systemLarge: return "large"
    default: return "small"
    }
  }
}

struct StatusWidgetView: View {
  let entry: StatusEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetRenderingMode) private var renderingMode

  var body: some View {
    let palette = renderingMode == .accented ? BoardPalette.tinted : (scheme == .light ? BoardPalette.light : .dark)
    GeometryReader { proxy in
      Group {
        if let board = entry.board {
          BoardWidget(
            board: board, frame: WidgetFrame(family: family, size: proxy.size), place: entry.place, now: entry.date,
            counting: entry.counting, palette: palette, actions: .widget(family: WidgetFrame(family: family, size: proxy.size).familyKey))
        } else {
          // Nothing written yet, or a snapshot this widget cannot read: no numbers rather than invented ones.
          GhostexLogo(size: 16).padding(16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
      }
    }
    // The set's sizes are fixed; larger text would clip rows, which is the reason for the cap.
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .modifier(TerminalCardsGate(fullColor: renderingMode == .fullColor))
    .widgetBackground(palette.background)
  }
}

/// Sets `boardTerminalCards`: in full colour on the widget's own background (iOS 17, which also runs the cards'
/// buttons), not in StandBy or on the tinted Home Screen, which remove the background or the colour.
private struct TerminalCardsGate: ViewModifier {
  let fullColor: Bool

  func body(content: Content) -> some View {
    if #available(iOS 17.0, *) {
      content.modifier(ContainerBackgroundShown(fullColor: fullColor))
    } else {
      content
    }
  }

  @available(iOS 17.0, *)
  private struct ContainerBackgroundShown: ViewModifier {
    let fullColor: Bool
    @Environment(\.showsWidgetContainerBackground) private var background

    func body(content: Content) -> some View {
      content.environment(\.boardTerminalCards, fullColor && background)
    }
  }
}

extension View {
  /// The widget's background; StandBy and the tinted Home Screen remove it (iOS 17 `containerBackground`).
  @ViewBuilder
  func widgetBackground(_ color: Color) -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(for: .widget) { color }
    } else {
      background(color)
    }
  }
}

/// One widget of any size, drawn edge to edge (the set's paddings are its own; the system margins are off).
struct BoardWidget: View {
  let board: GhostexBoard
  let frame: WidgetFrame
  let place: GhostexPlace
  let now: Date
  /// iOS counts the times on from `now`; else they stand at it.
  var counting = false
  let palette: BoardPalette
  let actions: BoardActions

  var body: some View {
    Group {
      switch frame.family {
      case .systemMedium:
        MediumBoard(
          board: board, size: frame.size, place: place, now: now, counting: counting, palette: palette, actions: actions)
      case .systemLarge:
        LargeBoard(
          board: board, size: frame.size, place: place, now: now, counting: counting, palette: palette, actions: actions)
      default:
        SmallBoard(
          board: board, size: frame.size, place: place, now: now, counting: counting, palette: palette, actions: actions)
      }
    }
    .frame(width: frame.size.width, height: frame.size.height, alignment: .topLeading)
    .foregroundStyle(palette.text)
    .gxTag("surface")
  }
}

// MARK: - Header

/// The widgets' one header line: mark, counts or the empty sentence, pager flush right; a hairline under it.
struct WidgetHeader<Left: View>: View {
  let height: CGFloat
  let gap: CGFloat
  let logo: CGFloat
  let border: Bool
  let pager: PagerView?
  @ViewBuilder let left: () -> Left
  var palette: BoardPalette

  var body: some View {
    VStack(spacing: 0) {
      // The counts (or the empty sentence) take the free room, as `flex: 1 1 auto` does; the pager sits flush right.
      HStack(spacing: gap) {
        GhostexLogo(size: logo)
        left()
        if let pager { pager }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .frame(height: border ? height - 5 : height)
      if border {
        Spacer(minLength: 4).frame(height: 4)
        palette.line.frame(height: 1)
      }
    }
    .frame(height: height)
    .gxTag("hl")
  }
}

// MARK: - Rows

/// The time at the end of a widget's row.
enum RowTime {
  /// "since 10:31", "last known", or nothing.
  case text(String?)
  /// "11m": counted on by iOS from `now`, or standing at it; nothing without a start.
  case elapsed(since: Date?, now: Date, counting: Bool)

  /// The room an elapsed time takes until an entry gives it more (`GhostexWidgetTimes`); nil for a text, which takes its
  /// own.
  func room(size: CGFloat, hoursOnly: Bool = false) -> CGFloat? {
    guard case let .elapsed(since?, now, _) = self else { return nil }
    let whole = GhostexWidgetTimes.widest(minutes: Int(now.timeIntervalSince(since) / 60))
    let widest = hoursOnly ? BoardTime.hours(whole) : whole
    let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .regular)
    return (widest as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
  }
}

/// A row's time, whole and flush right. One iOS counts on gets a fixed room: sized to its text it made iOS leave out
/// what follows it (`ActivityClock`).
struct RowTimeText: View {
  let time: RowTime
  let size: CGFloat
  let lineHeight: CGFloat
  let color: Color
  var tabular = true
  /// The least width; nil: the time's own.
  var column: CGFloat? = nil
  /// An elapsed time from one hour on without its minutes ("1h").
  var hoursOnly = false

  var body: some View {
    content
      .frame(minWidth: column, alignment: .trailing)
      .fixedSize(horizontal: true, vertical: false)
      .gxTag("time")
  }

  @ViewBuilder
  private var content: some View {
    switch time {
    case .text(let text):
      BoardLine(text ?? "", size: size, lineHeight: lineHeight, color: color, tabular: tabular).fixedSize()
    case let .elapsed(since, now, counting):
      let whole = BoardTime.elapsed(from: since, to: now) ?? ""
      let elapsed = hoursOnly ? BoardTime.hours(whole) : whole
      if counting, since != nil {
        ElapsedText(since: since, frozenAt: nil, size: size, lineHeight: lineHeight, color: color, hoursOnly: hoursOnly)
          .frame(width: time.room(size: size, hoursOnly: hoursOnly), alignment: .trailing)
          .gxValue(elapsed)
      } else {
        BoardLine(elapsed, size: size, lineHeight: lineHeight, color: color, tabular: tabular).fixedSize()
      }
    }
  }
}

/// A medium or large row: mark, name over project on the left, dot and state over time flush right.
struct GridRowView: View {
  struct Style {
    var height: CGFloat
    var mark: CGFloat
    var nameSize: CGFloat
    var nameLine: CGFloat
    var projectSize: CGFloat
    var projectLine: CGFloat
    var stateSize: CGFloat
    var stateLine: CGFloat
    var stateDot: CGFloat
    var timeSize: CGFloat
    var timeLine: CGFloat
    var idleWeight: Font.Weight
  }

  let session: GhostexBoardSession
  let style: Style
  /// Not drawn on an idle row.
  let time: RowTime
  let first: Bool
  let palette: BoardPalette
  /// Free above the row and part of its link.
  var airAbove: CGFloat = 0

  var body: some View {
    let idle = session.status == .idle
    HStack(spacing: 8) {
      AgentMarkView(iconId: session.icon, tint: session.tint, size: style.mark, color: palette.markColor(tint: session.tint))
        .frame(width: 20)
      Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 1) {
        GridRow(alignment: .firstTextBaseline) {
          BoardLine(session.name, size: style.nameSize, weight: idle ? style.idleWeight : .semibold,
            lineHeight: style.nameLine, color: idle ? palette.secondary : palette.text)
            .frame(maxWidth: .infinity, alignment: .leading)
            .gxTag("name")
          if idle {
            Color.clear.frame(width: 0, height: 0)
          } else {
            StateLabel(status: session.status, size: style.stateSize, lineHeight: style.stateLine, dot: style.stateDot,
              gap: 5, dimmed: session.lastKnown, palette: palette)
              .gridColumnAlignment(.trailing)
          }
        }
        GridRow(alignment: .firstTextBaseline) {
          if idle {
            BoardLine(session.whereText, size: style.projectSize, lineHeight: style.projectLine, color: palette.secondary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .gridCellColumns(2)
              .gxTag("proj")
          } else {
            BoardLine(session.whereText, size: style.projectSize, lineHeight: style.projectLine, color: palette.secondary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .gxTag("proj")
            RowTimeText(time: time, size: style.timeSize, lineHeight: style.timeLine, color: palette.secondary)
          }
        }
      }
    }
    .frame(height: style.height)
    .frame(maxWidth: .infinity)
    .overlay(alignment: .top) { if !first { palette.line.frame(height: 1) } }
    .gxTag("row")
    .padding(.top, airAbove)
    .gxTag("row-link")
    .modifier(SessionLink(session: session))
  }
}

/// A row opens its session, a question row its question card, and on an approval card the name with the command its
/// session: a tap counts anywhere in it, also between the texts. Without a session to open (the file of the version
/// before names none) it is one VoiceOver element too.
///
/// CDXC:Widgets 2026-12-23 WHY: Above and below a card's buttons the link reaches their tap area. In a strip that belonged
/// to nothing iOS gave a tap up to 5 pt above "Deny" or "Approve" to the button (Lock Screen, iOS 27.2 simulator), so a
/// tap meant for the command answered; where the link touches the buttons it got the tap from 1 pt on (expanded island).
struct SessionLink: ViewModifier {
  let session: GhostexBoardSession

  func body(content: Content) -> some View {
    if let url = session.deepLink {
      Link(destination: url) { content.contentShape(Rectangle()) }
    } else {
      content.accessibilityElement(children: .combine)
    }
  }
}

/// Dot and state word, neutral text.
struct StateLabel: View {
  let status: GhostexSessionStatus
  let size: CGFloat
  let lineHeight: CGFloat
  let dot: CGFloat
  let gap: CGFloat
  /// A row of a computer whose data is old: the dot at 45 %, text at full contrast.
  var dimmed: Bool = false
  var weight: Font.Weight = .medium
  var text: String? = nil
  /// Tabular digits; false where the set draws proportional ones (`LineRowView.Style.tabular`).
  var tabular: Bool = true
  /// The words' colour where they are not neutral.
  var ink: Color? = nil
  var showsDot: Bool = true
  let palette: BoardPalette

  var body: some View {
    HStack(spacing: gap) {
      if showsDot { StatusDot(color: palette.dot(status), size: dot).opacity(dimmed ? 0.45 : 1) }
      BoardLine(
        text ?? status.word, size: size, weight: weight, lineHeight: lineHeight, color: ink ?? palette.text,
        tabular: tabular)
    }
    .fixedSize()
    .gxTag("st")
  }
}

/// What stands in the state's place on an approval card: its position ("Approval 1/3"), or `answer`'s word, "Sending…"
/// without a dot, "Not sent" and "No reply" with the red one.
struct PositionLabel: View {
  let text: String
  var answer: GhostexTappedAnswer? = nil
  let status: GhostexSessionStatus
  var size: CGFloat = 11
  var tabular: Bool = true
  let palette: BoardPalette

  var body: some View {
    let sending = answer?.state == .sending
    StateLabel(status: status, size: size, lineHeight: 14, dot: 7, gap: 4, weight: .semibold, text: text, tabular: tabular,
      ink: answer == nil || sending ? palette.text : palette.failed, showsDot: !sending, palette: palette)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(answer.map { sending ? "Sending, \($0.choice)" : text } ?? text)
  }
}

/// A Lock-Screen-style row, used in the widgets' approval cards: mark, name (+ project), state flush right
/// against a fixed time column. The card links it together with its command.
struct LineRowView: View {
  struct Style {
    var height: CGFloat
    var mark: CGFloat
    var nameSize: CGFloat
    var nameLine: CGFloat
    var projectSize: CGFloat
    var projectLine: CGFloat
    var stateSize: CGFloat
    var stateLine: CGFloat
    var positionSize: CGFloat = 11
    var timeSize: CGFloat
    var timeLine: CGFloat = 13
    /// The time column's least width, which a time under an hour keeps to; nil: the time's own width ("since 10:31" in
    /// the large card).
    var timeWidth: CGFloat?
    var rowWidth: Double
    /// Tabular digits in the row's texts. The large card's row draws proportional ones, as the set does: tabular
    /// "Approval 1/3" and "since 10:31" take 6 pt more and would cut the title.
    var tabular: Bool = true
  }

  let session: GhostexBoardSession
  let style: Style
  let position: String?
  let time: RowTime
  let palette: BoardPalette
  /// What became of a tapped answer, in the position's place.
  var answer: GhostexTappedAnswer? = nil

  var body: some View {
    let position = answer?.word ?? position
    let extra = max(0, (position.map { GhostexHeaderFit.textWidth($0, size: 11.5, bold: true) } ?? 50) - 50)
    // The rule leaves 28 pt for the time; a longer one takes its room from the project, then from the name.
    let longer = max(0, Double(time.room(size: style.timeSize) ?? 0) - 28)
    let showsProject = GhostexHeaderFit.lockProjectFits(
      name: session.name, project: session.whereText, status: session.status,
      extraRight: (position == nil ? 0 : extra) + longer, rowWidth: style.rowWidth)
    HStack(spacing: 6) {
      AgentMarkView(iconId: session.icon, tint: session.tint, size: style.mark, color: palette.markColor(tint: session.tint))
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        BoardLine(session.name, size: style.nameSize, weight: .semibold, lineHeight: style.nameLine, color: palette.text,
          tabular: style.tabular)
          .layoutPriority(1)
          .gxTag("name")
        if showsProject {
          BoardLine(session.whereText, size: style.projectSize, lineHeight: style.projectLine, color: palette.secondary,
            tabular: style.tabular)
            .gxTag("proj")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if let position {
        PositionLabel(
          text: position, answer: answer, status: session.status, size: style.positionSize, tabular: style.tabular,
          palette: palette)
      } else {
        StateLabel(status: session.status, size: style.stateSize, lineHeight: style.stateLine, dot: 7, gap: 4,
          dimmed: session.lastKnown, tabular: style.tabular, palette: palette)
      }
      RowTimeText(
        time: time, size: style.timeSize, lineHeight: style.timeLine, color: palette.secondary, tabular: style.tabular,
        column: style.timeWidth)
    }
    .frame(height: style.height)
    .gxTag("row")
  }
}

/// The command lines of a card; a gap stands on a quiet ground, so it reads as no part of the
/// command.
struct CommandLines: View {
  let lines: [GhostexCommandLine]
  let size: CGFloat
  let lineHeight: CGFloat
  let palette: BoardPalette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
        HStack(spacing: 0) {
          if let gap = line.gap {
            BoardLine(gap, size: size, lineHeight: lineHeight, color: palette.secondary)
              .fixedSize()
              .background(RoundedRectangle(cornerRadius: 3, style: .continuous).fill(palette.buttonNeutral))
              .gxTag("gap")
          }
          BoardLine(line.gap == nil || line.text.isEmpty ? line.text : " " + line.text, size: size,
            lineHeight: lineHeight, color: palette.secondary)
        }
      }
    }
    // A gap may be drawn a little wider than the card (`GhostexCommandParts`); it counts for no more than the card's
    // width, or it moves the header and the buttons to the side.
    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
    .gxTag("ab-cmd")
  }
}

// MARK: - Small

struct SmallBoard: View {
  let board: GhostexBoard
  let size: CGSize
  let place: GhostexPlace
  let now: Date
  let counting: Bool
  let palette: BoardPalette
  let actions: BoardActions
  @Environment(\.boardTerminalCards) private var terminalCards
  @Environment(\.displayScale) private var displayScale

  private var contentWidth: CGFloat { size.width - 18 }

  /// Free between the command and the buttons' tap area, so that a tap on the command does not answer.
  private static let air: CGFloat = 13.3

  /// The height under the header.
  private func pageRoom(twoLine: Bool) -> CGFloat { size.height - 8 - 6 - (twoLine ? 37 : 22) }

  /// The height between the name and the buttons' tap area.
  private func textRoom(twoLine: Bool) -> CGFloat { pageRoom(twoLine: twoLine) - 5 - 13.5 - 3 - 44 }

  /// Command lines the card's text area holds between the header and the air above the buttons. One line always stands,
  /// so the smallest widget (141 pt) under a header of two lines keeps only 11.3 pt of air.
  private func maxLines(twoLine: Bool) -> Int {
    max(1, Int(((textRoom(twoLine: twoLine) - Self.air) / 13).rounded(.down)))
  }

  /// How far "Not sent" reaches into the buttons' tap area: it stands right under the last line of a full command, at the
  /// same height under a shorter one, so that a tap on it does not answer. Only on the smallest widget under a header of
  /// two lines a rest of it (1.7 pt) lies there.
  private func failureReach(twoLine: Bool) -> CGFloat {
    FailureLine.height - (textRoom(twoLine: twoLine) - CGFloat(maxLines(twoLine: twoLine)) * 13)
  }

  /// Part 1 of a long command: its start, the gap and the end on a line each. Where the card holds only two lines there
  /// is room for the start alone.
  private func commandRoom(twoLine: Bool) -> GhostexCommandRoom {
    let lines = maxLines(twoLine: twoLine)
    return GhostexCommandRoom(lines: lines, start: lines - 2, endOnOwnLine: true)
  }

  /// The rows of the list: under a header of two lines only those that stand there whole, above the line that says when
  /// old data was read.
  private func listRows(twoLine: Bool) -> (only: Int, paged: Int) {
    guard twoLine else { return (4, 3) }
    let room = pageRoom(twoLine: true) - (footer == nil ? 0 : 14)
    return (min(4, Int(room / rowHeight(paged: false))), min(3, Int(room / rowHeight(paged: true))))
  }

  private func plan(twoLine: Bool) -> GhostexBoardPlan {
    let room = commandRoom(twoLine: twoLine)
    let width = contentWidth
    return GhostexBoardPlan(
      board: board, surface: .small, place: place, controls: actions.controls, terminalCards: terminalCards,
      parts: { CommandLayout.parts($0, size: 11, width: width, room: room).count },
      smallRows: listRows(twoLine: twoLine))
  }

  /// The pages, and whether the header takes two lines: only where its numbers alone do not fit beside the arrows, so
  /// that none is missing. Judged by the widest arrows any page has under one line, so it is the same on every page.
  private var layout: (plan: GhostexBoardPlan, twoLine: Bool) {
    let plan = plan(twoLine: false)
    let arrows = plan.everyPager.map { PagerView.width($0, style: .small, scale: displayScale) + 3 }.max() ?? 0
    let numbers = HeaderCounts.numbersWidth(board.countList, style: .small, scale: displayScale)
    return numbers > contentWidth - 12 - 3 - arrows ? (self.plan(twoLine: true), true) : (plan, false)
  }

  var body: some View {
    let counts = board.countList
    let (plan, twoLine) = layout
    if case .empty = plan.page {
      VStack(spacing: 0) {
        WidgetHeader(height: 22, gap: 5, logo: 16, border: false, pager: nil, left: { EmptyView() }, palette: palette)
        NoneLine(form: .column, palette: palette)
      }
      .padding(16)
      // Where the list has it, in the free edge below the sentence, which stays in its place.
      .overlay(alignment: .bottom) { updatedLine.padding(.horizontal, 9).padding(.bottom, 6) }
    } else {
      let pager = plan.pager.map { PagerView(pager: $0, style: .small, palette: palette, actions: actions) }
      VStack(spacing: 0) {
        if twoLine {
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 3) {
              GhostexLogo(size: 12, radius: 3)
              Spacer(minLength: 0)
              if let pager { pager }
            }
            .frame(height: 18)
            HeaderCounts(counts: counts, words: false, style: twoLineCounts, palette: palette).frame(height: 12)
          }
          .padding(.bottom, 4)
          .overlay(alignment: .bottom) { palette.line.frame(height: 1).offset(y: 1) }
          .padding(.bottom, 1)
          .gxTag("hl-2")
        } else {
          WidgetHeader(height: 22, gap: 3, logo: 12, border: true, pager: pager, left: {
            HeaderCounts(counts: counts, style: .small, palette: palette)
          }, palette: palette)
        }
        switch plan.page {
        case let .approval(session, _, _, part, _, _):
          approval(session, part: part, page: plan.page, twoLine: twoLine)
        case let .rows(active, idle):
          rows(active + idle, paged: pager != nil)
        case .empty:
          EmptyView()
        }
      }
      .padding(.top, 8)
      .padding(.horizontal, 9)
      .padding(.bottom, 6)
    }
  }

  /// The numbers on their own line: 4 pt apart, 3 pt where only that fits.
  private var twoLineCounts: CountStyle {
    var style = CountStyle.small
    style.gapNumbers = 4
    let fits = HeaderCounts.numbersWidth(board.countList, style: style, scale: displayScale) <= contentWidth
    return fits ? style : .small
  }

  /// The "Terminal view" card's words: only the second sentence where both leave its button no room to stand whole.
  /// They may reach 10 pt past `textRoom` before it leaves the widget: the 6 pt under the button and the widget's own
  /// 6 pt, less the 2 pt under the text. The last 0.5 pt, half the button's border, keeps both at 158 pt under a header
  /// of two lines.
  private func terminalHint(twoLine: Bool) -> String {
    let room = GhostexCommandRoom(lines: 8, start: 0)
    let lines = CommandLayout.parts(TerminalCard.hint, size: 11, width: contentWidth, room: room)[0].count
    return CGFloat(lines) * 13 <= textRoom(twoLine: twoLine) + 10.5 ? TerminalCard.hint : TerminalCard.shortHint
  }

  @ViewBuilder
  private func approval(_ session: GhostexBoardSession, part: Int, page: GhostexBoardPage, twoLine: Bool) -> some View {
    let lines = CommandLayout.cardLines(
      session, part: part, size: 11, width: contentWidth, room: commandRoom(twoLine: twoLine),
      terminalHint: terminalHint(twoLine: twoLine))
    let sending = session.answer.flatMap { $0.state == .sending ? $0 : nil }
    let failed = sending == nil ? session.answer : nil
    // "Sending…" takes the place of the button that reads on.
    let partButton = sending == nil ? page.readOn.map { PartButton(readOn: $0, palette: palette, actions: actions) } : nil
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 4) {
        AgentMarkView(iconId: session.icon, tint: session.tint, size: 13, color: palette.markColor(tint: session.tint))
        BoardLine(session.name, size: 11.5, weight: .semibold, lineHeight: 13.5, color: palette.text)
          .frame(maxWidth: .infinity, alignment: .leading)
        // Keeps the button's place; the button itself lies over the card's link, not inside it.
        if let partButton { partButton.face.hidden().accessibilityHidden(true) }
        if let sending {
          PositionLabel(text: sending.word, answer: sending, status: session.status, palette: palette)
        }
      }
      .frame(height: 13.5)
      .gxTag("sa-who")
      CommandLines(lines: lines, size: 11, lineHeight: 13, palette: palette)
        .opacity(sending == nil ? 1 : palette.restingCommand)
    }
    .padding(.top, 5)
    .padding(.bottom, 2)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .gxTag("sa-body")
    .modifier(SessionLink(session: session))
    .overlay(alignment: .topTrailing) {
      if let partButton { partButton.frame(height: 13.5).padding(.top, 5) }
    }
    CardButtons(page: page, style: failed == nil ? .small : .smallFailed, palette: palette, actions: actions)
      .failureLine(failed, reach: failureReach(twoLine: twoLine), palette: palette)
  }

  /// Old data on one page (up to 4 rows) packs the rows to 27 pt; on several pages they keep 29 pt with tighter lines.
  private func rowHeight(paged: Bool) -> CGFloat { board.showsOldData && !paged ? 27 : 29 }

  @ViewBuilder
  private func rows(_ sessions: [GhostexBoardSession], paged: Bool) -> some View {
    let height = rowHeight(paged: paged)
    let tight = board.showsOldData && paged
    VStack(spacing: 0) {
      ForEach(Array(sessions.enumerated()), id: \.offset) { offset, session in
        smallRow(session, first: offset == 0, height: height, tight: tight)
      }
      Spacer(minLength: 0)
    }
    .frame(maxHeight: .infinity, alignment: .top)
    .gxTag("srows")
    updatedLine
  }

  /// When old data was read; nil while it is current.
  private var footer: String? { BoardTime.staleFooter(board, controls: actions.controls, compact: true) }

  @ViewBuilder
  private var updatedLine: some View {
    if let footer {
      let line = { (text: String) in BoardLine(text, size: 11, lineHeight: 13, color: palette.secondary) }
      wholeLine(line(footer)) {
        // "Updated" or the computer's name gives way, so that the time and "paused" always stand.
        if let name = board.staleFooter?.host {
          HStack(spacing: 0) {
            line(name)
            line(String(footer.dropFirst(name.count))).fixedSize(horizontal: true, vertical: false)
          }
        } else {
          line(footer.replacingOccurrences(of: "Updated ", with: ""))
        }
      }
      .gxTag("upd")
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.top, 1)
      .gxTag("upd-line")
    }
  }

  /// `line` whole, its letters a little closer where only that fits, else `shorter`; VoiceOver always reads it whole.
  /// iOS moves the letters of a text closer by itself before it cuts it, but `ViewThatFits` measures them as they are:
  /// alone it would shorten lines that stand there whole.
  private func wholeLine(_ line: BoardLine, @ViewBuilder shorter: () -> some View) -> some View {
    ViewThatFits(in: .horizontal) {
      line
      line.tracking(-0.27)
      shorter()
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(line.text)
  }

  /// A row's name, a sleeping computer's beside it. Where both do not fit, the session's name gives way first, down to
  /// 50 pt (about 6 letters and "…"), then the computer's too; a shorter session's name stays whole.
  @ViewBuilder
  private func smallName(_ session: GhostexBoardSession, tight: Bool) -> some View {
    let idle = session.status == .idle
    let line = { (text: String) in
      BoardLine(text, size: 11, weight: idle ? .medium : .semibold, lineHeight: tight ? 11.5 : 13,
        color: idle ? palette.secondary : palette.text)
    }
    let whole = line(session.lastKnown ? "\(session.name) · \(session.computer ?? "")" : session.name)
    if session.lastKnown, let computer = session.computer {
      let font = UIFont.monospacedDigitSystemFont(ofSize: 11, weight: idle ? .medium : .semibold)
      let least = min(50, (session.name as NSString).size(withAttributes: [.font: font]).width.rounded(.up))
      wholeLine(whole) {
        HStack(spacing: 0) {
          line(session.name).frame(idealWidth: least)
          line(" · \(computer)").fixedSize(horizontal: true, vertical: false)
        }
        HStack(spacing: 0) {
          line(session.name)
          line(" · \(computer)").frame(width: contentWidth - 17 - least, alignment: .leading)
        }
      }
    } else {
      whole
    }
  }

  private func smallRow(_ session: GhostexBoardSession, first: Bool, height: CGFloat, tight: Bool) -> some View {
    let idle = session.status == .idle
    return VStack(alignment: .leading, spacing: 0.5) {
      HStack(spacing: 4) {
        AgentMarkView(iconId: session.icon, tint: session.tint, size: 13, color: palette.markColor(tint: session.tint))
        smallName(session, tight: tight)
          .frame(maxWidth: .infinity, alignment: .leading)
          .gxTag("name")
      }
      .frame(height: 13)
      HStack(alignment: .firstTextBaseline, spacing: 0) {
        if idle {
          BoardLine(session.whereText, size: 11, lineHeight: 11.5, color: palette.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
          let state = StateLabel(status: session.status, size: 11, lineHeight: tight ? 11 : 12, dot: 6.5, gap: 4,
            dimmed: session.lastKnown, palette: palette)
          // `justify-content: space-between` with a 4 pt gap.
          let line = { (hoursOnly: Bool) in
            HStack(alignment: .firstTextBaseline, spacing: 0) {
              state
              Spacer(minLength: 4)
              RowTimeText(
                time: session.lastKnown ? .text("last known") : .elapsed(since: session.since, now: now, counting: counting),
                size: 11, lineHeight: tight ? 11 : 12, color: palette.secondary, hoursOnly: hoursOnly)
            }
          }
          let long = session.since.map { now.timeIntervalSince($0) >= 3600 } ?? false
          if session.lastKnown || long {
            // A time from one hour on first loses its minutes, then it is left out. Without "last known" the paler dot,
            // the computer beside the name and the footer still say it is old. VoiceOver reads the whole line.
            ViewThatFits(in: .horizontal) {
              line(false)
              if !session.lastKnown { line(true) }
              state.frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityRepresentation { line(false) }
          } else {
            line(false)
          }
        }
      }
      .padding(.leading, 17)
      .frame(height: tight ? 11.25 : 12.75)
    }
    // A state and a time too wide for the row count for no more than its width, or they move the header and the footer to
    // the side.
    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    .frame(height: height - 2 - (first ? 0 : 1))
    .padding(.top, first ? 1 : 2)
    .padding(.bottom, 1)
    .overlay(alignment: .top) { if !first { palette.line.frame(height: 1) } }
    .gxTag("srow")
    .modifier(SessionLink(session: session))
  }
}

// MARK: - Medium

struct MediumBoard: View {
  let board: GhostexBoard
  let size: CGSize
  let place: GhostexPlace
  let now: Date
  let counting: Bool
  let palette: BoardPalette
  let actions: BoardActions
  @Environment(\.boardTerminalCards) private var terminalCards

  private var contentWidth: CGFloat { size.width - 24 }

  var body: some View {
    let counts = board.countList
    let plan = GhostexBoardPlan(
      board: board, surface: .medium, place: place, controls: actions.controls, terminalCards: terminalCards
    ) { command in
      CommandLayout.parts(command, size: 11, width: contentWidth, room: commandRoom).count
    }
    let pager = plan.pager.map { PagerView(pager: $0, style: .widget, palette: palette, actions: actions) }
    let isCard: Bool = { if case .approval = plan.page { return true } else { return false } }()
    VStack(spacing: 0) {
      if case let .empty(idle) = plan.page, idle.isEmpty {
        WidgetHeader(height: 24, gap: 5, logo: 15, border: false, pager: nil, left: { EmptyView() }, palette: palette)
        NoneLine(form: .wide, palette: palette)
        updatedLine
      } else {
        WidgetHeader(height: 24, gap: pager != nil ? 4 : 5, logo: 15, border: true, pager: pager, left: {
          if counts.isEmpty {
            NoneLine(form: .header, palette: palette)
          } else {
            HeaderCounts(counts: counts, style: .regular, palette: palette)
          }
        }, palette: palette)
        switch plan.page {
        case let .approval(session, _, _, part, _, _):
          card(session, part: part, page: plan.page)
        case let .rows(active, idle):
          listRows(active + idle)
        case let .empty(idle):
          listRows(idle)
        }
      }
    }
    .padding(.top, isCard ? 7 : 8)
    .padding(.horizontal, 12)
    .padding(.bottom, isCard ? 3 : 6)  }

  /// The lines that leave at least 22 pt free above the buttons' tap area, so that a tap on the command does not answer
  /// and "Not sent" stands there. Part 1 of a long command keeps the last one for the gap and the command's end.
  private var commandRoom: GhostexCommandRoom {
    let room = size.height - 10 - 24 - (2 + 18 + 2 + 1 + 22 + 44)
    let lines = max(1, Int((room / 12.5).rounded(.down)))
    return GhostexCommandRoom(lines: lines, start: lines - 1)
  }

  private var stale: Bool { board.showsOldData }

  @ViewBuilder
  private func listRows(_ sessions: [GhostexBoardSession]) -> some View {
    let style = GridRowView.Style(
      height: stale ? 32 : 36, mark: 18, nameSize: 13, nameLine: 15, projectSize: 11, projectLine: 13, stateSize: 11.5,
      stateLine: 14, stateDot: 7, timeSize: 11, timeLine: 12.5, idleWeight: .semibold)
    VStack(spacing: 0) {
      ForEach(Array(sessions.enumerated()), id: \.offset) { offset, session in
        GridRowView(
          session: session, style: style,
          time: .elapsed(since: session.since, now: now, counting: counting),
          first: offset == 0, palette: palette)
      }
      Spacer(minLength: 0)
    }
    .frame(maxHeight: .infinity, alignment: .top)
    .gxTag("rows")
    updatedLine
  }

  /// When old data was read; nothing while it is current.
  @ViewBuilder
  private var updatedLine: some View {
    if let footer = BoardTime.staleFooter(board, controls: actions.controls, compact: false) {
      BoardLine(footer, size: 11, lineHeight: 13, color: palette.secondary)
        .gxTag("upd")
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 1)
        .gxTag("upd-line")
    }
  }

  @ViewBuilder
  private func card(_ session: GhostexBoardSession, part: Int, page: GhostexBoardPage) -> some View {
    let lines = CommandLayout.cardLines(session, part: part, size: 11, width: contentWidth, room: commandRoom)
    let answer = session.answer
    let sending = answer?.state == .sending
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 2) {
        LineRowView(
          session: session,
          style: LineRowView.Style(
            height: 18, mark: 16, nameSize: 13, nameLine: 15, projectSize: 11, projectLine: 13, stateSize: 12,
            stateLine: 15, timeSize: 11, timeWidth: 28, rowWidth: 314),
          position: page.positionLabel, time: .elapsed(since: session.since, now: now, counting: counting),
          palette: palette, answer: sending ? answer : nil)
        CommandLines(lines: lines, size: 11, lineHeight: 12.5, palette: palette)
          .opacity(sending ? palette.restingCommand : 1)
          .padding(.top, 1)
      }
      // All the height above the buttons.
      .frame(maxHeight: .infinity, alignment: .top)
      .gxTag("ab-link")
      .modifier(SessionLink(session: session))
      CardButtons(page: page, style: .medium, palette: palette, actions: actions)
        .failureLine(sending ? nil : answer, reach: 2, palette: palette)
    }
    .padding(.top, 2)
    .frame(maxHeight: .infinity)
    .gxTag("ab")
  }
}

// MARK: - Large

struct LargeBoard: View {
  let board: GhostexBoard
  let size: CGSize
  let place: GhostexPlace
  let now: Date
  let counting: Bool
  let palette: BoardPalette
  let actions: BoardActions
  @Environment(\.boardTerminalCards) private var terminalCards

  private var contentWidth: CGFloat { size.width - 24 }
  private var usage: Bool { !board.usageBars.isEmpty }
  private var stale: Bool { board.showsOldData }

  var body: some View {
    let counts = board.countList
    let plan = GhostexBoardPlan(
      board: board, surface: .large(usage: usage), place: place, controls: actions.controls, terminalCards: terminalCards
    ) { command in
      CommandLayout.parts(command, size: 12, width: contentWidth, room: commandRoom).count
    } rowsBelow: { session in
      let lines = CommandLayout.cardLines(session, part: 0, size: 12, width: contentWidth, room: commandRoom).count
      return max(0, Int((cardRoom - Self.cardHeight - CGFloat(lines) * 15) / Self.belowCard.height))
    }
    let pager = plan.pager.map { PagerView(pager: $0, style: .widget, palette: palette, actions: actions) }
    VStack(spacing: 0) {
      if case let .empty(idle) = plan.page, idle.isEmpty {
        WidgetHeader(height: 24, gap: 5, logo: 16, border: false, pager: nil, left: { EmptyView() }, palette: palette)
        NoneLine(form: .wide, palette: palette)
      } else {
        WidgetHeader(height: 24, gap: pager != nil ? 4 : 5, logo: 16, border: true, pager: pager, left: {
          if counts.isEmpty {
            NoneLine(form: .header, palette: palette)
          } else {
            HeaderCounts(counts: counts, style: .regular, palette: palette)
          }
        }, palette: palette)
        switch plan.page {
        case let .approval(session, _, _, part, _, below):
          card(session, part: part, page: plan.page, rowBelow: !below.isEmpty)
          rowList(
            below, style: usage ? Self.belowCardUsage : Self.belowCard, grow: true, airAbove: Self.airBelow)
        case let .rows(active, idle):
          rowList(active + idle, style: listStyle(rows: active.count + idle.count, pages: plan.pages.count), grow: true)
        case let .empty(idle):
          rowList(idle, style: Self.regular(usage ? 38 : 37), grow: true)
        }
      }
      if usage { usageBox }
      if let footer = BoardTime.staleFooter(board, controls: actions.controls, compact: false) {
        BoardLine(footer, size: 11, lineHeight: 13, color: palette.secondary)
          .gxTag("upd")
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.top, 1)
          .gxTag("upd-line")
      }
    }
    .padding(.vertical, 8)
    .padding(.horizontal, 12)  }

  /// The list's row height: 38 with usage bars, 35 from 7 rows, 52 for one or two rows, else 37.
  private func listStyle(rows: Int, pages: Int) -> GridRowView.Style {
    if usage { return Self.regular(38) }
    if rows >= 7 { return Self.regular(35) }
    if rows <= 2 && pages == 1 { return Self.regular(52) }
    return Self.regular(37)
  }

  static func regular(_ height: CGFloat) -> GridRowView.Style {
    GridRowView.Style(
      height: height, mark: 20, nameSize: 15, nameLine: 19, projectSize: 13, projectLine: 17, stateSize: 13, stateLine: 16,
      stateDot: 8, timeSize: 11, timeLine: 13, idleWeight: .medium)
  }

  static let belowCard = GridRowView.Style(
    height: 38, mark: 20, nameSize: 14, nameLine: 17, projectSize: 12.5, projectLine: 16, stateSize: 12.5, stateLine: 16,
    stateDot: 7.5, timeSize: 11, timeLine: 13, idleWeight: .medium)

  static let belowCardUsage = GridRowView.Style(
    height: 38, mark: 20, nameSize: 14, nameLine: 17, projectSize: 12, projectLine: 15, stateSize: 12, stateLine: 15,
    stateDot: 7.5, timeSize: 11, timeLine: 13, idleWeight: .medium)

  /// Free between the command and the buttons' tap area, and between that and the row below: enough that a tap on either
  /// rarely answers. Each belongs to the link beside it (`SessionLink`). "Not sent" stands in the upper one.
  private static let airAbove: CGFloat = 11
  private static let airBelow: CGFloat = 8

  /// The approval card without its command lines: its paddings, the name's row, the air and the buttons.
  private static let cardHeight: CGFloat = 4 + 22 + 3 + airAbove + 44 + airBelow

  /// The height an approval card and the rows below it have: 14 pt less over the footer of a computer with old data.
  private var cardRoom: CGFloat { size.height - 16 - 24 - (usage ? 89 : 0) - (stale ? 14 : 0) }

  /// Up to four lines. Part 1 of a long command keeps the last one for the gap and the command's end.
  private var commandRoom: GhostexCommandRoom {
    let lines = max(1, min(4, Int(((cardRoom - Self.cardHeight) / 15).rounded(.down))))
    return GhostexCommandRoom(lines: lines, start: lines - 1)
  }

  @ViewBuilder
  private func rowList(
    _ sessions: [GhostexBoardSession], style: GridRowView.Style, grow: Bool, airAbove: CGFloat = 0
  ) -> some View {
    VStack(spacing: 0) {
      ForEach(Array(sessions.enumerated()), id: \.offset) { offset, session in
        GridRowView(
          session: session, style: style,
          time: .text(session.since.map { "since \(BoardTime.clock($0))" }),
          first: offset == 0, palette: palette, airAbove: offset == 0 ? airAbove : 0)
      }
      if grow { Spacer(minLength: 0) }
    }
    .frame(maxHeight: grow ? .infinity : nil, alignment: .top)
    .gxTag("rows")
  }

  @ViewBuilder
  private func card(_ session: GhostexBoardSession, part: Int, page: GhostexBoardPage, rowBelow: Bool) -> some View {
    let lines = CommandLayout.cardLines(session, part: part, size: 12, width: contentWidth, room: commandRoom)
    let answer = session.answer
    let sending = answer?.state == .sending
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        LineRowView(
          session: session,
          style: LineRowView.Style(
            height: 22, mark: 18, nameSize: 14.5, nameLine: 18, projectSize: 12, projectLine: 15, stateSize: 12,
            stateLine: 15, timeSize: 11, timeWidth: nil, rowWidth: 314, tabular: false),
          position: page.positionLabel, time: .text(session.since.map { "since \(BoardTime.clock($0))" }),
          palette: palette, answer: sending ? answer : nil)
        CommandLines(lines: lines, size: 12, lineHeight: 15, palette: palette)
          .opacity(sending ? palette.restingCommand : 1)
          .padding(.top, 3)
      }
      .padding(.bottom, Self.airAbove)
      .gxTag("ab-link")
      .modifier(SessionLink(session: session))
      CardButtons(page: page, style: .regular, palette: palette, actions: actions)
        .failureLine(sending ? nil : answer, reach: 3, palette: palette)
    }
    .padding(.top, 4)
    // The last point of the air below is the hairline over the rows; the air itself is the first row's, if there is one.
    .overlay(alignment: .bottom) { palette.line.frame(height: 1).offset(y: Self.airBelow) }
    .padding(.bottom, rowBelow ? 0 : Self.airBelow)
    .gxTag("ab")
  }

  private var usageBox: some View {
    VStack(spacing: 4) {
      palette.line.frame(height: 1).gxTag("hr")
      Grid(horizontalSpacing: 16, verticalSpacing: 6) {
        ForEach(Array(stride(from: 0, to: board.usageBars.count, by: 2)), id: \.self) { start in
          GridRow {
            usageBar(board.usageBars[start])
            if start + 1 < board.usageBars.count {
              usageBar(board.usageBars[start + 1])
            } else {
              Color.clear.frame(height: 37)
            }
          }
        }
      }
      .gxTag("usage")
    }
    .padding(.top, 4)
    .gxTag("ubox")
  }

  private func usageBar(_ bar: GhostexBoardUsageBar) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 4) {
        BoardLine(bar.label, size: 11, weight: .semibold, lineHeight: 13, color: palette.text)
        Spacer(minLength: 0)
        BoardLine("\(Int(bar.usedPercent.rounded()))%", size: 11, weight: .semibold, lineHeight: 13, color: palette.text)
          .fixedSize()
      }
      GeometryReader { proxy in
        ZStack(alignment: .leading) {
          RoundedRectangle(cornerRadius: 3, style: .continuous).fill(palette.track)
          RoundedRectangle(cornerRadius: 3, style: .continuous).fill(palette.bar)
            .frame(width: proxy.size.width * bar.usedPercent / 100)
        }
      }
      .frame(height: 5)
      ResetLine(resetsAt: bar.resetsAt, now: now, counting: counting, palette: palette)
    }
    .frame(maxWidth: .infinity)
    .gxTag("ubar")
    .accessibilityElement(children: .combine)
  }
}

/// "Resets 2h 18m", gone once the reset passed; counts down by itself on iOS 18.
struct ResetLine: View {
  let resetsAt: Date?
  let now: Date
  let counting: Bool
  let palette: BoardPalette

  /// Counted down by iOS as `remaining` writes it, from `seconds` before the reset on: whole units, never rounded up, days
  /// of 24 hours. The two units stay; the entry a day before the reset (`GhostexWidgetTimes`) changes them.
  ///
  /// CDXC:Widgets 2026-12-23 WHY: The range up to the reset, not `durationOffset`: that offset is negative before its
  /// date, and iOS wrote "Resets -2h 19m" for 2h 18m.
  static func units(_ seconds: TimeInterval) -> Date.ComponentsFormatStyle {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    return .init(style: .narrow, calendar: calendar, fields: seconds > 86400 ? [.day, .hour] : [.hour, .minute])
  }

  /// "2h 18m", "3d 6h": the two largest units, as the set writes them.
  static func remaining(_ seconds: TimeInterval) -> String {
    let minutes = Int(seconds / 60)
    let (days, hours, rest) = (minutes / 1440, minutes % 1440 / 60, minutes % 60)
    if days > 0 { return hours > 0 ? "\(days)d \(hours)h" : "\(days)d" }
    if hours > 0 { return rest > 0 ? "\(hours)h \(rest)m" : "\(hours)h" }
    return "\(max(1, rest))m"
  }

  var body: some View {
    Group {
      if let resetsAt, resetsAt > now {
        let seconds = resetsAt.timeIntervalSince(now)
        // The last minute stands ("1m"): its entry comes from `GhostexWidgetTimes`.
        if counting, seconds > 60, #available(iOS 18.0, *) {
          Text("Resets \(Text(.dateRange(endingAt: resetsAt), format: Self.units(seconds)))")
        } else {
          Text("Resets \(Self.remaining(seconds))")
        }
      } else {
        Text(" ")
      }
    }
    .font(.system(size: 11))
    .monospacedDigit()
    .foregroundStyle(palette.secondary)
    .lineLimit(1)
    .frame(maxWidth: .infinity, alignment: .leading)
    .frame(height: 13)
  }
}
