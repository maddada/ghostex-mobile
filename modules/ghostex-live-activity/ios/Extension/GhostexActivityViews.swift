import SwiftUI
import WidgetKit

// The extension compiles `Shared/` into its own module; the Swift test package (`Package.swift`) has it as a
// separate module.
#if canImport(GhostexLiveActivityModel)
  import GhostexLiveActivityModel
#endif

// The Live Activity of the approved design: the Lock Screen card (364 / 371 / 338 × ≤ 160 pt),
// the expanded island (364 × ≤ 160 pt), compact (its two places as 28 pt circles, in portrait as while the island is
// limited in width), minimal (37; while limited in width a 28 pt circle). The same board, header, pager, rows and
// approval card as the widgets (`GhostexBoardParts.swift`).

// MARK: - Board from the content state

extension GhostexActivityAnswer {
  /// The same answer as the widgets carry it, which says what a card shows of it.
  var entry: GhostexAnswerEntry {
    let state: GhostexAnswerEntry.State = {
      switch self.state {
      case .sending: return .sending
      case .sent: return .sent
      case .notSent: return .notSent
      case .noReply: return .noReply
      }
    }()
    return GhostexAnswerEntry(
      machineId: machineId, sessionId: sessionId, requestId: requestId, command: command, approve: approve, state: state,
      until: until)
  }
}

extension GhostexActivityContent {
  /// The board this content shows at `now`. Content from a computer or an older app has only the three-valued `state`
  /// and `counts`: its waiting rows read as waiting (or a question). Where a row has a `status`, that is its state,
  /// also for a turn that is over: one whose last message needs the user waits, since it finished, until new content
  /// arrives. A finished row says how long the agent worked, from `startedAt` to `finishedAt`. It reads as finished until
  /// its `expiresAt` (its 2 minutes after the finish) and as idle at or after it, or without one, so it is no longer
  /// drawn on the Lock Screen or in the island. The header counts stay the
  /// content's: `counts` leave finished agents out; `statusCounts` count them under `finished`, so each finished row
  /// past its window is taken out of there again. `moreCount` (rows the producer cut for the 4 KB limit or could not give a row) stays on the board, so the
  /// last list page names them ("+N more"). A finished agent among them leaves both numbers at its time in
  /// `hiddenFinishedUntil`; a computer's content has no such times, so its numbers keep it until new content arrives.
  func board(isStale: Bool, now: Date) -> GhostexBoard {
    var expired = 0
    let sessions = agents.map { row -> GhostexBoardSession in
      var status = row.status.flatMap(GhostexSessionStatus.init(rawValue:)) ?? {
        switch row.state {
        case .working: return .working
        case .waiting: return row.asksQuestion ? .question : .waiting
        case .finished: return .finished
        }
      }()
      let since = status == .finished ? row.startedAt : row.finishedAt ?? row.startedAt
      let until = status == .finished ? row.finishedAt : nil
      if status == .finished, row.expiresAt.map({ now < $0 }) != true {
        expired += 1
        status = .idle
      }
      // Said only where the row names the very command that was answered: one without it (a computer's push) may ask
      // something new. The content keeps the answer until the app's own row names it.
      let tapped = row.approval?.command == nil ? nil : answers?.first(where: row.isAsked(by:))?.entry
      let taken = tapped?.isSpent(at: now) ?? false
      let approval = row.approval.map {
        GhostexApprovalRequest(
          requestId: $0.requestId, command: $0.command, display: $0.display,
          answerable: $0.answerable == true && !taken)
      }
      return GhostexBoardSession(
        machineId: row.target.machineId, sessionId: row.target.sessionId, name: row.agentName, icon: row.agentIcon,
        tint: row.agentTint, project: row.project, computer: row.computer, status: status, since: since,
        until: until, lastKnown: row.lastKnown ?? false, approval: status == .approval ? approval : nil,
        answerInTerminal: status == .approval && row.answerInTerminal == true, answer: tapped?.shown(at: now))
    }
    let hiddenExpired = (hiddenFinishedUntil ?? []).filter { updatedAt.addingTimeInterval(TimeInterval($0)) <= now }.count
    var counts: [GhostexSessionStatus: Int] = [:]
    if let statusCounts {
      for status in GhostexSessionStatus.allCases where status.isActive {
        counts[status] = max(0, statusCounts[status.rawValue] ?? 0)
      }
      counts[.finished] = max(0, (counts[.finished] ?? 0) - expired - hiddenExpired)
    } else {
      counts[.working] = self.counts.working
      counts[.waiting] = self.counts.waiting
    }
    return GhostexBoard(
      sessions: sessions, counts: counts, dataTime: updatedAt, isStale: isStale,
      staleComputers: (staleComputers ?? []).map { GhostexStaleComputer(name: $0.name, readAt: $0.readAt) },
      moreCount: moreCount - hiddenExpired)
  }

  /// The board an activity's view draws: judged at the moment it is drawn (`Date()`), never at the content's data time,
  /// so a finished row whose 2 minutes ran out is not shown again as waiting when old content is drawn anew.
  func boardAtDrawing(isStale: Bool) -> GhostexBoard {
    board(isStale: isStale, now: Date())
  }

  /// Where the pager stands on this content's board.
  var boardPlace: GhostexPlace {
    guard let place else { return .start }
    let card = place.card.map {
      GhostexCardKey(machineId: $0.machineId, sessionId: $0.sessionId, requestId: $0.requestId, command: $0.command)
    }
    return GhostexPlace(card: card, index: place.index)
  }
}

/// The time in a row: minutes in the state ("11m"), counting on by itself (iOS 18) or standing at `frozenAt`; empty for a
/// session without a time.
struct ElapsedText: View {
  let since: Date?
  /// Where the time stands; nil while it counts on.
  let frozenAt: Date?
  let size: CGFloat
  let lineHeight: CGFloat
  let color: Color
  /// The edge the text keeps to in a frame wider than itself.
  var alignment: TextAlignment = .trailing
  /// A counted time without its minutes ("1h").
  var hoursOnly = false

  private static let minutes = Date.ComponentsFormatStyle(style: .narrow, fields: [.hour, .minute])
  static let hours = Date.ComponentsFormatStyle(style: .narrow, fields: [.hour])

  var body: some View {
    Group {
      if let since {
        if let frozenAt {
          Text(BoardTime.elapsed(from: since, to: max(since, frozenAt)) ?? "")
        } else if #available(iOS 18.0, *) {
          Text(.dateRange(startingAt: since), format: hoursOnly ? Self.hours : Self.minutes)
        } else {
          Text(timerInterval: since...Date.distantFuture, countsDown: false)
        }
      } else {
        Text("")
      }
    }
    .font(.system(size: size))
    .monospacedDigit()
    .foregroundStyle(color)
    .lineLimit(1)
    .multilineTextAlignment(alignment)
    .frame(height: lineHeight)
  }
}

/// The time text of a row on an activity surface: frozen at `frozenAt` (the data time of old content, and the geometry
/// audit), and in a finished row at its finish, whether the content is old or not.
struct ActivityClock {
  /// The width of a running time: room for "23h 59m", or "1:02:03" of the timer before iOS 18.
  static let runningWidth: CGFloat = 52

  let frozenAt: Date?

  /// A row's time column, `width` wide and without clipping: a time under one hour stands flush right in it; one from an
  /// hour on ("1h 2m") is drawn whole from the column's start and runs past its end where it is longer.
  ///
  /// CDXC:LiveActivity 2026-12-22 WHY: A running time needs a fixed width. Sized to its text (`fixedSize`) it made iOS
  /// leave out everything after the first row on the Lock Screen and in the expanded island: the command, Deny and
  /// Approve, and every other row. iOS lays the text out once and then only counts it on, so a time from one hour on
  /// starts at the column's start from the beginning, where the next minutes have room. A time that passes the hour
  /// without new content stays flush right until the next content.
  @ViewBuilder
  func column(_ session: GhostexBoardSession, size: CGFloat, width: CGFloat, palette: BoardPalette) -> some View {
    let standsAt = session.until ?? frozenAt
    let long = session.since.map { (standsAt ?? Date()).timeIntervalSince($0) >= 3600 } ?? false
    if standsAt == nil, session.since != nil {
      text(session, standsAt: nil, size: size, palette: palette, alignment: long ? .leading : .trailing)
        .frame(width: Self.runningWidth, alignment: long ? .leading : .trailing)
        .frame(width: width, alignment: long ? .leading : .trailing)
    } else {
      text(session, standsAt: standsAt, size: size, palette: palette)
        .fixedSize()
        .frame(width: width, alignment: long ? .leading : .trailing)
    }
  }

  private func text(
    _ session: GhostexBoardSession, standsAt: Date?, size: CGFloat, palette: BoardPalette,
    alignment: TextAlignment = .trailing
  ) -> some View {
    ElapsedText(
      since: session.since, frozenAt: standsAt, size: size, lineHeight: 13, color: palette.secondary, alignment: alignment)
  }
}

// MARK: - Lock Screen card

extension GhostexBoardSession {
  /// The answer a list row names in its state's place: one without a word from the computer, also when iOS ended the
  /// app on the way. By then the data is old and its card is gone.
  var unconfirmedAnswer: GhostexTappedAnswer? { answer?.state == .noReply ? answer : nil }
}

/// A row of the Lock Screen and the expanded island: mark, name and (when both fit) project, state flush right, a time
/// column of its style's width.
struct LockRow: View {
  struct Style {
    var height: CGFloat
    var mark: CGFloat
    var nameSize: CGFloat
    var nameLine: CGFloat
    var projectSize: CGFloat
    var projectLine: CGFloat
    var stateSize: CGFloat
    var stateLine: CGFloat
    var rowWidth: Double = 336
    /// The time's column, and what stays free between it and the row's end. On the Lock Screen "23h 59m" (47.4 pt) runs
    /// past the row's end and still stands whole in the 14 pt before the card's edge.
    var timeWidth: CGFloat = 35
    var timeInset: CGFloat = 0

    /// A list row of the Lock Screen: four of them and the footer make a card of 159 pt.
    static let regular = Style(
      height: 28, mark: 18, nameSize: 14, nameLine: 18, projectSize: 12, projectLine: 16, stateSize: 12, stateLine: 15)
    static let card = Style(
      height: 18, mark: 18, nameSize: 14, nameLine: 18, projectSize: 12, projectLine: 16, stateSize: 12, stateLine: 15)
    static let island = Style(
      height: 21, mark: 18, nameSize: 13.5, nameLine: 16, projectSize: 12, projectLine: 16, stateSize: 11.5, stateLine: 14,
      timeWidth: islandTimeWidth, timeInset: islandTimeInset)
    static let islandCard = Style(
      height: 18, mark: 18, nameSize: 13.5, nameLine: 16, projectSize: 12, projectLine: 16, stateSize: 11.5, stateLine: 14,
      timeWidth: islandTimeWidth, timeInset: islandTimeInset)

    /// iOS cuts what runs past the expanded island's edge, and its round corner reaches 5 pt into the third row (read from
    /// one picture of an iPhone 18 Pro Max). "1h 20m" (40.6 pt) stands whole before that; "23h 59m" still loses most of
    /// its "m" in the third row.
    static let islandTimeWidth: CGFloat = 41
    static let islandTimeInset: CGFloat = 5
  }

  let session: GhostexBoardSession
  let style: Style
  let position: String?
  let clock: ActivityClock
  let palette: BoardPalette
  /// What became of a tapped answer, in the state's place.
  var answer: GhostexTappedAnswer? = nil

  var body: some View {
    let position = answer?.word ?? position
    // The rule leaves 28 pt for the time; the wider columns of the Lock Screen and the island take the rest from the
    // project, then from the name.
    let extra =
      max(0, (position.map { GhostexHeaderFit.textWidth($0, size: 11.5, bold: true) } ?? 50) - 50)
      + Double(style.timeWidth + style.timeInset) - 28
    let project: String? = {
      if GhostexHeaderFit.lockProjectFits(
        name: session.name, project: session.whereText, status: session.status, extraRight: extra, rowWidth: style.rowWidth)
      {
        return session.whereText
      }
      // An old computer's row still says "last known" when its full project does not fit.
      if session.lastKnown, let computer = session.computer,
        GhostexHeaderFit.lockProjectFits(
          name: session.name, project: "\(computer) · last known", status: session.status, extraRight: extra,
          rowWidth: style.rowWidth)
      {
        return "\(computer) · last known"
      }
      // Where the computer's name does not fit either, the row still says that its data is old.
      if session.lastKnown,
        GhostexHeaderFit.lockProjectFits(
          name: session.name, project: "last known", status: session.status, extraRight: extra, rowWidth: style.rowWidth)
      {
        return "last known"
      }
      return nil
    }()
    HStack(spacing: 6) {
      AgentMarkView(iconId: session.icon, tint: session.tint, size: style.mark, color: palette.markColor(tint: session.tint))
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        BoardLine(session.name, size: style.nameSize, weight: .semibold, lineHeight: style.nameLine, color: palette.text)
          .layoutPriority(1)
          .gxTag("name")
        if let project {
          BoardLine(project, size: style.projectSize, lineHeight: style.projectLine, color: palette.secondary).gxTag("proj")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if let position {
        PositionLabel(text: position, answer: answer, status: session.status, palette: palette)
      } else {
        StateLabel(status: session.status, size: style.stateSize, lineHeight: style.stateLine, dot: 7, gap: 4,
          dimmed: session.lastKnown, palette: palette)
      }
      clock.column(session, size: 11, width: style.timeWidth, palette: palette).gxTag("time")
        .padding(.trailing, style.timeInset)
    }
    .frame(height: style.height)
    .gxTag("row")
  }
}

extension View {
  /// This opens `session` on a tap and is one element for VoiceOver, which says so. A row without a session to open (a
  /// computer the phone is not paired with) says nothing.
  func opens(_ session: GhostexBoardSession) -> some View {
    accessibilityElement(children: .combine)
      .accessibilityHint(session.deepLink == nil ? Text(verbatim: "") : Text("Opens this session"))
      .modifier(SessionLink(session: session))
  }
}

/// The hairline footer of the Lock Screen and the expanded island: the unlock hint (a locked phone shows no
/// command and no buttons), "Updated … · Approvals paused" (old data pauses the buttons) or "Approvals paused" (a
/// request the app cannot answer here), and on the last list page "+N more" for the sessions the content carries no
/// row for (as the expanded island said before the set).
struct LockFooter: View {
  enum Kind { case unlock, updated(String) }

  let kind: Kind?
  var more: Int = 0
  /// Off where no row stands between the header's hairline and the footer (a list page that only names "+N more").
  var hairline = true
  let palette: BoardPalette
  /// Around the hairline; with it and the 13 pt line the footer takes 15 pt.
  var marginTop: CGFloat = 0
  var paddingTop: CGFloat = 1
  var insets: (leading: CGFloat, trailing: CGFloat) = (0, 0)
  var weight: Font.Weight = .medium

  /// The footer of a list page: the unlock hint while answerable approvals wait on a locked phone, unless the whole
  /// board is old; then old data, then "Approvals paused" without a data time while an approval shows whose request the
  /// app cannot answer here (a request known only from a push, without its text, or not answerable with exact buttons),
  /// then the unlock hint for approvals counted without a row. Without controls (iOS 16) nothing is offered, so
  /// nothing pauses and nothing asks to unlock; old data still says "Updated …". Nil when none applies.
  static func kind(board: GhostexBoard, locked: Bool, controls: Bool) -> Kind? {
    if controls, locked, !board.isStale, board.hasAnswerableApproval { return .unlock }
    // Without either card nothing else says why a current computer's approval has no buttons.
    let held = board.active.contains {
      $0.status == .approval && !$0.lastKnown && !$0.hasLiveCard && !$0.hasTerminalCard
    }
    if let footer = BoardTime.staleFooter(board, controls: controls, compact: false, held: held) { return .updated(footer) }
    guard controls else { return nil }
    let approvals = board.counts[.approval, default: 0] > 0
    if board.hasHeldApproval { return .updated("Approvals paused") }
    if locked && approvals { return .unlock }
    return nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if hairline { palette.line.frame(height: 1) }
      HStack(spacing: 6) {
        Group {
          switch kind {
          case .unlock?:
            HStack(spacing: 4) {
              Image(systemName: "lock").font(.system(size: 9, weight: .medium)).frame(width: 10, height: 11).opacity(0.85)
                .accessibilityHidden(true)
              BoardLine("Unlock for approvals", size: 11, weight: .medium, lineHeight: 13, color: palette.secondary)
            }
            .foregroundStyle(palette.secondary)
          case .updated(let text)?:
            BoardLine(text, size: 11, weight: weight, lineHeight: 13,
              color: palette.secondary)
          case nil:
            EmptyView()
          }
        }
        .gxTag("lfoot-hint")
        if more > 0 {
          Spacer(minLength: 0)
          BoardLine("+\(more) more", size: 11, weight: .semibold, lineHeight: 13, color: palette.secondary)
            .fixedSize()
            .gxTag("lfoot-more")
        }
      }
      .padding(.top, paddingTop)
      .padding(.leading, insets.leading)
      .padding(.trailing, insets.trailing)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.top, marginTop)
    .gxTag("lfoot")
  }
}

struct LockScreenBoard: View {
  let board: GhostexBoard
  let width: CGFloat
  let locked: Bool
  let place: GhostexPlace
  let clock: ActivityClock
  let actions: BoardActions
  var palette: BoardPalette = .lockScreen

  private var commandWidth: CGFloat { width - 28 }

  var body: some View {
    // The Lock Screen shows the "Terminal view" card (one of its approved pictures); a locked phone offers no card.
    let plan = GhostexBoardPlan(
      board: board, surface: .lock(locked: locked), place: place, controls: actions.controls, terminalCards: true
    ) { command in
      CommandLayout.parts(command, size: 11, width: commandWidth, room: Self.commandRoom).count
    }
    let footer = LockFooter.kind(board: board, locked: locked, controls: plan.controls)
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        GhostexLogo(size: 15)
        HeaderCounts(counts: board.countList, style: .lock, palette: palette)
        if let pager = plan.pager { PagerView(pager: pager, style: .card, palette: palette, actions: actions) }
      }
      .frame(height: 19)
      .padding(.bottom, 2)
      .overlay(alignment: .bottom) { palette.line.frame(height: 1).offset(y: 1) }
      .padding(.bottom, 1)
      .gxTag("lhead")
      switch plan.page {
      case let .approval(session, _, _, part, _, _):
        ApprovalCardBody(
          session: session, part: part, page: plan.page, width: commandWidth, room: Self.commandRoom,
          row: .card, buttons: .regular, commandColor: palette.secondary,
          clock: clock, palette: palette, actions: actions, air: 14)
      case let .rows(active, _):
        VStack(spacing: 0) {
          ForEach(Array(active.enumerated()), id: \.offset) { _, session in
            LockRow(
              session: session, style: .regular, position: nil, clock: clock, palette: palette,
              answer: locked ? nil : session.unconfirmedAnswer)
              .opens(session)
          }
        }
        .gxTag("rows")
        if footer != nil || plan.moreCount > 0 {
          LockFooter(kind: footer, more: plan.moreCount, hairline: !active.isEmpty, palette: palette)
        }
      case .empty:
        // Without rows but with a count (a session without the time its row needs) the counts and "+N more" speak alone.
        if board.countList.isEmpty { NoneLine(form: .header, palette: palette).padding(.top, 2) }
        if footer != nil || plan.moreCount > 0 {
          LockFooter(kind: footer, more: plan.moreCount, hairline: false, palette: palette)
        }
      }
    }
    .padding(.top, 6)
    .padding(.horizontal, 14)
    .padding(.bottom, 4)
    .frame(width: width, alignment: .topLeading)
    .foregroundStyle(palette.text)
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .gxTag("surface")
  }

  /// Up to four lines, the most the ≤ 160 pt card holds (159 pt with the air above the buttons); part 1 of a longer
  /// command shows its first two and, on a third, the gap and its end.
  static let commandRoom = GhostexCommandRoom(lines: 4, start: 2)
}

/// The open approval card of the Lock Screen and the expanded islands.
struct ApprovalCardBody: View {
  let session: GhostexBoardSession
  let part: Int
  let page: GhostexBoardPage
  let width: CGFloat
  let room: GhostexCommandRoom
  let row: LockRow.Style
  let buttons: CardButtons.Style
  let commandColor: Color
  let clock: ActivityClock
  let palette: BoardPalette
  let actions: BoardActions
  var topPadding: CGFloat = 0
  /// Free between the command and the buttons' tap area, so that a tap on the command does not answer; it opens the
  /// session too (`SessionLink`). "Not sent: Approve" stands in it, so the card keeps its height; without it (the
  /// expanded island) "Not sent" stands beside the name.
  var air: CGFloat = 0
  /// What the "Terminal view" card says in the command's place.
  var terminalHint = TerminalCard.hint

  var body: some View {
    let lines = CommandLayout.cardLines(
      session, part: part, size: 11, width: width, room: room, terminalHint: terminalHint)
    var commandPalette = palette
    commandPalette.secondary = commandColor
    let answer = session.answer
    let sending = answer?.state == .sending
    return VStack(alignment: .leading, spacing: 0) {
      // One link: the name's line alone is lower than the 28 pt a tap needs.
      VStack(alignment: .leading, spacing: 0) {
        LockRow(
          session: session, style: row, position: page.positionLabel, clock: clock, palette: palette,
          answer: sending || air == 0 ? answer : nil)
        CommandLines(lines: lines, size: 11, lineHeight: 12.5, palette: commandPalette)
          .opacity(sending ? palette.restingCommand : 1)
          .padding(.top, 1)
          // A locked phone shows no command text; the plan offers no card there, this keeps it out of redaction too.
          .privacySensitive()
      }
      .padding(.bottom, air)
      .gxTag("ab-link")
      .opens(session)
      // Over the link, not in it: VoiceOver reads it as an element of its own.
      .overlay(alignment: .bottomLeading) {
        if let answer, !sending, air > 0 {
          // Reaches 3 pt into the buttons' tap area, whose upper edge is empty.
          FailureLine(answer: answer, palette: palette).fixedSize().offset(y: 3)
        }
      }
      CardButtons(page: page, style: buttons, palette: palette, actions: actions)
    }
    .padding(.top, topPadding)
    .gxTag("ab")
  }
}

// MARK: - Expanded island

/// The expanded island's parts, so the system's regions and the audit's whole card are the same views.
struct ExpandedIsland {
  let board: GhostexBoard
  let place: GhostexPlace
  let clock: ActivityClock
  let actions: BoardActions
  let duo: Bool
  /// 364 (regular, Duo folded) or 371 (Duo unfolded).
  var width: CGFloat = 364
  let palette: BoardPalette = .island

  var horizontalPadding: CGFloat { duo ? 16 : 20 }
  var contentWidth: CGFloat { width - 2 - 2 * horizontalPadding }

  var plan: GhostexBoardPlan {
    GhostexBoardPlan(
      board: board, surface: duo ? .duoExpanded : .expanded, place: place, controls: actions.controls,
      terminalCards: true
    ) { command in
      CommandLayout.parts(command, size: 11, width: contentWidth, room: Self.commandRoom).count
    }
  }

  /// Two lines, so the card with its three buttons stays within the island's 160 pt; part 1 of a longer command shows
  /// its first line and, on the second, the gap and its end.
  static let commandRoom = GhostexCommandRoom(lines: 2, start: 1)

  /// The page is the card of a command of two lines or of several parts. It leaves the counts no line of their own: iOS
  /// gives the region below the camera 95.5 pt (read from one picture of one device), and with that line it needs 106.
  /// Judged by part 1, so the head stays the same on every part.
  private var isTwoLineCard: Bool {
    guard case let .approval(session, _, _, _, _, _) = plan.page, !session.hasTerminalCard else { return false }
    return CommandLayout.cardLines(session, part: 0, size: 11, width: contentWidth, room: Self.commandRoom).count > 1
  }

  /// Where the counts stand; the mark's side and the part below the camera are separate views, so both read this.
  private var countsPlace: GhostexHeaderFit.IslandCounts {
    let plan = plan
    let singleRow: Bool = {
      guard case .rows = plan.page else { return false }
      return board.active.count == 1 && !plan.hasCards
    }()
    return GhostexHeaderFit.islandCounts(board.countList, twoLineCard: isTwoLineCard, singleRow: singleRow)
  }

  /// The counts take a line of their own below the camera.
  private var countsOnOwnLine: Bool { countsPlace == .ownLine }

  @ViewBuilder
  var leading: some View {
    HStack(spacing: 5) {
      GhostexLogo(size: 15, radius: 3.5)
      switch countsPlace {
      case .numbers(let gap):
        HeaderCounts(counts: board.countList, words: false, style: numbersStyle(gap: CGFloat(gap)), palette: palette)
      case .besideMark(let words):
        HeaderCounts(counts: board.countList, words: words, style: .island, palette: palette)
      case .ownLine, .hidden:
        EmptyView()
      }
    }
    .gxTag("di-exp-lead")
  }

  private func numbersStyle(gap: CGFloat) -> CountStyle {
    var style = CountStyle.island
    style.gapNumbers = gap
    return style
  }

  @ViewBuilder
  var trailing: some View {
    if let pager = plan.pager { PagerView(pager: pager, style: .card, palette: palette, actions: actions) }
  }

  /// The island widths a row can be judged at: Apple's expanded island (408 and 371 pt) and the set's 364 pt.
  private static let islandWidths: [CGFloat] = [408, 371, 364]

  /// Below the camera row, as iOS gets it: its rows judged at the widest island width whose region fits the width iOS
  /// offers (one rule for every expanded island, no device), as the Lock Screen card picks its width.
  var bottom: some View {
    ViewThatFits(in: .horizontal) {
      ForEach(Self.islandWidths, id: \.self) { island in
        bottom(rowsAt: island)
          .frame(idealWidth: island - 2 - 2 * horizontalPadding, maxWidth: .infinity, alignment: .leading)
      }
    }
  }

  /// The counts (where they have a line of their own), the card or rows judged for an island `island` pt wide, the footer.
  @ViewBuilder
  private func bottom(rowsAt island: CGFloat) -> some View {
    let plan = plan
    VStack(alignment: .leading, spacing: 0) {
      if countsOnOwnLine {
        HeaderCounts(counts: board.countList, style: .island, palette: palette)
          // `min-height: 16px` includes the 3 pt padding and the hairline (border-box).
          .frame(minHeight: 12)
          .padding(.bottom, 3)
          .overlay(alignment: .bottom) { palette.line.frame(height: 1).offset(y: 1) }
          .padding(.bottom, 1)
          .gxTag("di-exp-sub")
      }
      body(plan, island: island)
    }
  }

  @ViewBuilder
  private func body(_ plan: GhostexBoardPlan, island: CGFloat) -> some View {
    switch plan.page {
    case .approval(let session, _, _, let part, _, _):
      ApprovalCardBody(
        session: session, part: part, page: plan.page, width: contentWidth, room: Self.commandRoom,
        row: rowStyle(.islandCard, island: island),
        buttons: .island, commandColor: duo ? palette.secondary : Color(hex: 0xB5B5B5), clock: clock, palette: palette,
        actions: actions, topPadding: 2,
        // Counts on a line of their own leave the "Terminal view" card one line; the Duo's head holds them all.
        terminalHint: duo || !countsOnOwnLine ? TerminalCard.hint : TerminalCard.shortHint)
    case .rows(let active, _):
      VStack(spacing: 0) {
        ForEach(Array(active.enumerated()), id: \.offset) { _, session in
          LockRow(
            session: session, style: rowStyle(duo ? Self.duoRow : .island, island: island), position: nil, clock: clock,
            palette: palette, answer: session.unconfirmedAnswer)
            .opens(session)
        }
      }
      .gxTag("rows")
      footer(plan, hairline: !active.isEmpty)
    case .empty:
      // With nothing counted the island would hold only the mark: its footer then names the app.
      footer(plan, hairline: false, otherwise: board.countList.isEmpty ? .updated("Ghostex") : nil)
    }
  }

  /// The expanded island's footer (old data, "+N more" on its last page). The island draws no lock state of its own.
  /// `otherwise`: what stands there on current data.
  ///
  /// CDXC:LiveActivity 2026-12-23 WHY: The insets keep both ends clear of the round corner iOS cuts the island with (on an
  /// iPhone 18 Pro Max a circle of 36.5 pt, 5 pt outside the content): at 4 pt it cut the "e" of "+2 more". That needs
  /// 6.1 pt, "+999 more" a little more than 6.5 pt, a computer's name that begins with a descender a little more than
  /// 11 pt ("jupiter"). Both insets are whole pixels on a 3x screen. One inset for both ends would cut more of the long
  /// texts. The Duo's corner is not measured.
  @ViewBuilder
  private func footer(_ plan: GhostexBoardPlan, hairline: Bool, otherwise: LockFooter.Kind? = nil) -> some View {
    let kind = LockFooter.kind(board: board, locked: false, controls: plan.controls) ?? otherwise
    if kind != nil || plan.moreCount > 0 {
      LockFooter(
        kind: kind, more: plan.moreCount, hairline: hairline, palette: palette, marginTop: 1, paddingTop: 0,
        insets: duo ? (0, 0) : (11 + 1.0 / 3, 6 + 2.0 / 3), weight: .regular)
    }
  }

  static let duoRow = LockRow.Style(
    height: 22, mark: 18, nameSize: 13.5, nameLine: 16, projectSize: 12, projectLine: 16, stateSize: 11.5,
    stateLine: 14, timeWidth: LockRow.Style.islandTimeWidth, timeInset: LockRow.Style.islandTimeInset)

  /// A row judged at the set's row width for an island `island` pt wide (the island's width less 32 pt;
  /// 332 at 364, 339 at 371, 376 at 408), so whether its project or "<computer> · last known" fits follows the width
  /// the island has.
  private func rowStyle(_ style: LockRow.Style, island: CGFloat) -> LockRow.Style {
    var style = style
    style.rowWidth = Double(island) - 32
    return style
  }

  /// The whole card as the set draws it, for the geometry audit and the screenshots (the system draws the island's
  /// shape and places the regions on the device).
  var card: some View {
    VStack(alignment: .leading, spacing: 0) {
      if duo {
        HStack(spacing: 5) {
          GhostexLogo(size: 15, radius: 3.5)
          HeaderCounts(counts: board.countList, style: .island, palette: palette)
          trailing
        }
        // `min-height: 22px` includes the 3 pt padding and the hairline (border-box).
        .frame(minHeight: 18)
        .padding(.bottom, 3)
        .overlay(alignment: .bottom) { palette.line.frame(height: 1).offset(y: 1) }
        .padding(.bottom, 1)
        .gxTag("di-duo-exp-head")
        body(plan, island: width)
      } else {
        HStack(spacing: 6) {
          leading.frame(maxWidth: .infinity, alignment: .leading)
          Capsule().fill(Color(red: 7 / 255, green: 8 / 255, blue: 11 / 255)).frame(width: 106, height: 24)
            .gxTag("di-exp-cam")
          trailing.frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(minHeight: 24)
        .padding(.bottom, 3)
        .overlay(alignment: .bottom) { if !countsOnOwnLine { palette.line.frame(height: 1).offset(y: 1) } }
        .padding(.bottom, countsOnOwnLine ? 0 : 1)
        .gxTag("di-exp-top")
        bottom
      }
    }
    .padding(.vertical, 10)
    .padding(.horizontal, horizontalPadding)
    .padding(1)
    .frame(width: width, alignment: .topLeading)
    .background(RoundedRectangle(cornerRadius: duo ? 26 : 36, style: .continuous).fill(Color.black))
    .overlay(RoundedRectangle(cornerRadius: duo ? 26 : 36, style: .continuous).strokeBorder(.white.opacity(duo ? 0.12 : 0.10)))
    .foregroundStyle(palette.text)
    .gxTag("surface")
  }
}

extension GhostexBoardPlan {
  var hasCards: Bool { pages.contains { if case .approval = $0 { return true } else { return false } } }
}

// MARK: - Presentations

/// The Lock Screen card at the width the system gives it; on a locked phone no command text and no buttons.
///
/// The card wraps a command into explicit lines and parts, so it needs its width before it draws; the Lock Screen
/// gives no geometry to a static view without reading the whole height. So the card is laid out for each width of
/// the set (371, 364, 338 pt) and the widest that fits is shown, at the height its content needs; a wider card
/// draws the 371 pt layout centred.
struct LockScreenPresentation: View {
  let content: GhostexActivityContent
  let isStale: Bool
  /// The activity this card draws: its pager pages exactly this one.
  let activityID: String
  @Environment(\.redactionReasons) private var redaction

  static let widths: [CGFloat] = [371, 364, 338, 320]

  var body: some View {
    let board = content.boardAtDrawing(isStale: isStale)
    ViewThatFits(in: .horizontal) {
      ForEach(Self.widths, id: \.self) { width in
        LockScreenBoard(
          board: board, width: width, locked: redaction.contains(.privacy), place: content.boardPlace,
          clock: ActivityClock(frozenAt: isStale ? content.updatedAt : nil), actions: .activity(id: activityID))
      }
    }
    .frame(maxWidth: .infinity)
  }
}

/// The Dynamic Island of one activity, as the extension's `ActivityConfiguration` builds it
/// (`GhostexLiveActivityWidget.swift` only hands over the context): every region draws the one board judged at the
/// moment of drawing, so old content drawn anew does not show a finished row whose 2 minutes ran out as waiting. Each
/// slot's view is one property (`expandedLeading` … `minimal`), and `dynamicIsland` hands exactly these to its slots,
/// so the views a test renders are the ones the system gets; which slot receives which view is not readable outside
/// WidgetKit.
struct ActivityIsland {
  let board: GhostexBoard
  private let expanded: ExpandedIsland

  init(content: GhostexActivityContent, isStale: Bool, activityID: String) {
    self.board = content.boardAtDrawing(isStale: isStale)
    expanded = ExpandedIsland(
      board: board, place: content.boardPlace, clock: ActivityClock(frozenAt: isStale ? content.updatedAt : nil),
      actions: .activity(id: activityID), duo: false)
  }

  /// iOS cuts the upper corners of the expanded island's two head regions along its rounding, so the mark and the pager
  /// stand in from the edge and a little lower.
  private static let headInset: CGFloat = 6
  private static let headDrop: CGFloat = 2

  var expandedLeading: some View { expanded.leading.padding(.leading, Self.headInset).padding(.top, Self.headDrop) }
  var expandedTrailing: some View { expanded.trailing.padding(.trailing, Self.headInset).padding(.top, Self.headDrop) }
  var expandedBottom: some View { expanded.bottom }

  /// The compact island draws its two places as 28 pt circles in every state, in portrait as while the island is
  /// limited in width: one rule for every compact island (`LimitedWidthIsland`).
  var compactLeading: some View {
    LimitedWidthIsland(board: board, region: .leading).compositingGroup().opacity(strength)
  }

  var compactTrailing: some View {
    LimitedWidthIsland(board: board, region: .trailing).compositingGroup().opacity(strength)
  }

  var minimal: some View {
    IslandWidthReader { limited in
      if limited {
        LimitedWidthIsland(board: board, region: .minimal)
      } else {
        MinimalIsland(counts: board.countList)
      }
    }
    .compositingGroup()
    .opacity(strength)
  }

  /// The compact and the minimal island have no room for "Updated …": old data shows at half strength, the place as one
  /// picture (`compositingGroup`), or its fill would shine through the dots and numbers on it.
  private var strength: Double { board.isStale ? 0.5 : 1 }

  var dynamicIsland: DynamicIsland {
    DynamicIsland {
      DynamicIslandExpandedRegion(.leading) { expandedLeading }
      DynamicIslandExpandedRegion(.trailing) { expandedTrailing }
      DynamicIslandExpandedRegion(.bottom) { expandedBottom }
    } compactLeading: {
      compactLeading
    } compactTrailing: {
      compactTrailing
    } minimal: {
      minimal
    }
    .keylineTint(BoardPalette.island.approval)
  }
}

/// Passes `isDynamicIslandLimitedInWidth` (iOS 27) to its content; false where the system has no such state.
struct IslandWidthReader<Content: View>: View {
  @ViewBuilder let content: (Bool) -> Content

  var body: some View {
    #if canImport(UIKit, _version: 9127.0.85)
      if #available(iOS 27.0, *) {
        LimitedWidthEnvironment(content: content)
      } else {
        content(false)
      }
    #else
      content(false)
    #endif
  }
}

#if canImport(UIKit, _version: 9127.0.85)
  @available(iOS 27.0, *)
  private struct LimitedWidthEnvironment<Content: View>: View {
    @Environment(\.isDynamicIslandLimitedInWidth) private var limited
    let content: (Bool) -> Content

    var body: some View {
      content(limited)
    }
  }
#endif

// MARK: - Compact, minimal, width-limited

/// One state count in the island: dot and bold neutral number.
struct IslandChip: View {
  let status: GhostexSessionStatus
  let count: Int
  let size: CGFloat
  let lineHeight: CGFloat
  let dot: CGFloat
  let gap: CGFloat
  /// What VoiceOver reads; by default the count and its state's word.
  var label: String? = nil

  var body: some View {
    HStack(spacing: gap) {
      StatusDot(color: BoardPalette.island.dot(status), size: dot)
      // Proportional digits, as the approved design draws them here.
      BoardLine("\(count)", size: size, weight: .bold, lineHeight: lineHeight, color: Color(hex: 0xFAFAFA), tabular: false)
        .fixedSize()
        .gxTag("di-n")
    }
    .fixedSize()
    .gxTag("di-c")
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(label ?? "\(count) \(status.word)"))
  }
}

/// Status dots under the most urgent count where a circle has no room for every number.
struct IslandSubdots: View {
  let statuses: [GhostexSessionStatus]
  var size: CGFloat = 4

  var body: some View {
    HStack(spacing: 2) {
      ForEach(Array(statuses.prefix(4).enumerated()), id: \.offset) { _, status in
        StatusDot(color: BoardPalette.island.dot(status), size: size)
      }
    }
    .accessibilityHidden(true)
    .gxTag("di-subdots")
  }
}

/// The minimal island as one VoiceOver element that names every group with its number, also those the circle has only a
/// dot for; without labels the view stays as it is.
struct SpokenCounts: ViewModifier {
  let labels: [String]

  func body(content: Content) -> some View {
    if labels.isEmpty {
      content
    } else {
      content
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(labels.joined(separator: ", ")))
    }
  }
}

/// The minimal island (37 pt circle): one group, two stacked, three or four in a 2 × 2 grid, five as the top count
/// with four status dots.
struct MinimalIsland: View {
  let counts: [GhostexCountGroup]

  var body: some View {
    Group {
      switch counts.count {
      case 0:
        GhostexLogo(size: 14, radius: 3.5)
      case 1:
        IslandChip(
          status: counts[0].status, count: counts[0].count, size: 11.5, lineHeight: 13, dot: 6, gap: 2.5,
          label: counts[0].text)
      case 2:
        VStack(spacing: 1) {
          ForEach(Array(counts.enumerated()), id: \.offset) { _, item in
            IslandChip(
              status: item.status, count: item.count, size: 10, lineHeight: 11.5, dot: 5, gap: 2, label: item.text)
          }
        }
      case 3, 4:
        VStack(spacing: 1) {
          HStack(spacing: 2) { chips(Array(counts.prefix(2))) }
          HStack(spacing: 2) { chips(Array(counts.dropFirst(2))) }
        }
      default:
        VStack(spacing: 2) {
          IslandChip(
            status: counts[0].status, count: counts[0].count, size: 10, lineHeight: 11, dot: 5, gap: 2,
            label: counts[0].text)
          IslandSubdots(statuses: counts.dropFirst().map(\.status))
        }
      }
    }
    .frame(width: 31, height: 31)
    .gxTag("di-minimal")
    .modifier(SpokenCounts(labels: counts.map(\.text)))
  }

  @ViewBuilder
  private func chips(_ items: [GhostexCountGroup]) -> some View {
    ForEach(Array(items.enumerated()), id: \.offset) { _, item in
      IslandChip(status: item.status, count: item.count, size: 7.5, lineHeight: 8.5, dot: 4, gap: 1, label: item.text)
    }
  }
}

/// A 28 pt circle of the compact island, its fill without a light ring; the Ghostex mark when it has no group. A
/// place of the island (`side`) holds at most two colour groups, stacked, every number and its dot at the island's one
/// size; a group from 1000 on shows only a dot. The minimal circle holds one or two counts, or the top count with
/// status dots for three or more.
/// CDXC:Notifications 2026-12-07 WHY: The circles stay as structure (their fill); a light ring only takes room from
/// the numbers.
struct LimitedCircle: View {
  enum Form { case side, minimal }
  let groups: [IslandGroup]
  let form: Form
  /// The side's number and dot size, the same for every number of the island (`GhostexBoard.limitedPlaces`).
  var size = IslandPlaceSize(digits: 1, stacked: true)

  var body: some View {
    Group {
      if groups.isEmpty {
        GhostexLogo(size: 13, radius: 3)
      } else if form == .side {
        VStack(spacing: 0.5) {
          ForEach(Array(groups.enumerated()), id: \.offset) { _, group in side(group) }
        }
      } else if groups.count == 1 {
        IslandChip(
          status: groups[0].status, count: groups[0].count, size: 10.5, lineHeight: 12, dot: 5, gap: 1.5,
          label: groups[0].label)
      } else if groups.count == 2 {
        VStack(spacing: 0.5) {
          ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
            IslandChip(
              status: group.status, count: group.count, size: 8.5, lineHeight: 9.5, dot: 4, gap: 1.5, label: group.label)
          }
        }
      } else {
        VStack(spacing: 1.5) {
          IslandChip(
            status: groups[0].status, count: groups[0].count, size: 9.5, lineHeight: 10, dot: 4.5, gap: 1.5,
            label: groups[0].label)
          IslandSubdots(statuses: groups.dropFirst().map(\.status))
        }
      }
    }
    .frame(width: 28, height: 28)
    .background(Circle().fill(form == .side ? Self.placeFill : .black))
    .gxTag("di-circle")
    .modifier(SpokenCounts(labels: form == .minimal ? groups.map(\.label) : []))
  }

  static let placeFill = Color(red: 14 / 255, green: 16 / 255, blue: 20 / 255)

  /// One group of a place: its dot and number, or from 1000 on a dot alone (no number of any length fits there).
  @ViewBuilder
  private func side(_ group: IslandGroup) -> some View {
    if group.count >= 1000 {
      IslandSubdots(statuses: [group.status])
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(group.label))
    } else {
      IslandChip(
        status: group.status, count: group.count, size: size.number, lineHeight: size.number * 9.5 / 8.5, dot: size.dot,
        gap: 1.5, label: group.label)
    }
  }
}

/// The compact island's second place while there is only one group: the symbol the Sessions list draws for that
/// group's state, in its colour, on the place's fill. The working circle stands still here, while the list's turns.
/// VoiceOver skips the symbol: the first place already names the state and its count.
///
/// The five image sets `IslandStatus/IslandStatus-<state>` are the shapes of the app's
/// `src/components/sessions/unified/glyphs.tsx` (Tabler Icons, MIT, see THIRD_PARTY_NOTICES.md), drawn at one stroke
/// width that stays readable at this size.
struct IslandSymbol: View {
  let status: GhostexSessionStatus

  var body: some View {
    Image("IslandStatus-\(status.rawValue)", bundle: BoardAssets.bundle)
      .resizable()
      .foregroundStyle(BoardPalette.island.dot(status))
      .frame(width: 17, height: 17)
      .gxTag("di-symbol")
      .gxValue(status.rawValue)
      .frame(width: 28, height: 28)
      .background(Circle().fill(LimitedCircle.placeFill))
      .gxTag("di-circle")
      .accessibilityHidden(true)
  }
}

// MARK: - The compact island's places: the 28 pt circles

/// The compact island's two places, in portrait as while iOS reports the island limited in width
/// (`isDynamicIslandLimitedInWidth`: the iPhone Duo's vertical island, and a regular iPhone in landscape or beside a
/// second activity), and the minimal circle while limited in width. Every place draws its 28 pt circle, whatever size
/// iOS offers it. The two places hold the colour groups by rank (`limitedPlaces`): the leading place the most urgent,
/// the trailing place the next, at most two in each, red the sum of approvals and errors; with one group the trailing
/// place draws that group's symbol (`IslandSymbol`), with none both draw the Ghostex mark. The minimal circle keeps
/// every count and draws no symbol.
struct LimitedWidthIsland: View {
  enum Region { case leading, trailing, minimal }
  let board: GhostexBoard
  let region: Region

  var body: some View {
    let places = board.limitedPlaces
    switch region {
    case .trailing:
      if places.second.isEmpty, let only = places.first.first {
        IslandSymbol(status: only.symbol)
      } else {
        LimitedCircle(groups: places.second, form: .side, size: places.size)
      }
    case .leading:
      LimitedCircle(groups: places.first, form: .side, size: places.size)
    case .minimal:
      LimitedCircle(
        groups: board.countList.map { IslandGroup(status: $0.status, count: $0.count, label: $0.text) }, form: .minimal)
    }
  }
}

/// A colour group of the compact island's places: one dot colour and the number of sessions it stands for.
struct IslandGroup {
  let status: GhostexSessionStatus
  let count: Int
  /// The state whose symbol stands for the group (`IslandSymbol`).
  let symbol: GhostexSessionStatus
  /// What VoiceOver reads for it: each state it counts, with its own number.
  var label: String

  init(status: GhostexSessionStatus, count: Int, symbol: GhostexSessionStatus? = nil, label: String? = nil) {
    self.status = status
    self.count = count
    self.symbol = symbol ?? status
    self.label = label ?? "\(count) \(status.word)"
  }
}

/// The size of the compact island's numbers and of the dot before each.
struct IslandPlaceSize: Equatable {
  let number: CGFloat
  let dot: CGFloat

  /// By the digits of the longest number the two places draw. `stacked`: a place holds two groups; then the sizes
  /// stay as they were before a single group's numbers grew. Two groups of that many digits (dot, bold system font with
  /// proportional digits) stay inside its 28 pt circle at them; they are not the largest that would. A place with one
  /// group has room for more: its numbers grow to about the size of the clock beside the island, and the dot grows with
  /// them, so its colour stays as easy to see.
  init(digits: Int, stacked: Bool) {
    let two: CGFloat
    let one: CGFloat
    switch digits {
    case ...1: (two, one) = (12.5, 16.5)
    case 2: (two, one) = (11, 12.5)
    default: (two, one) = (8.5, 9)
    }
    let stackedDot: CGFloat = 4
    number = stacked ? two : one
    dot = stacked ? stackedDot : stackedDot * one / two
  }
}

extension GhostexBoard {
  /// The compact island's colour groups in rank order: red (approvals and errors as one group, their sum), pink
  /// (questions), light blue (finished and waiting, their sum), amber (working); a group without sessions is left out. Red's symbol is the
  /// error's as soon as one session failed: its count and label still name the approvals.
  var colourGroups: [IslandGroup] {
    let counts = countList
    let red = counts.filter { $0.status == .approval || $0.status == .error }
    var groups: [IslandGroup] = []
    if !red.isEmpty {
      groups.append(IslandGroup(
        status: red[0].status, count: red.reduce(0) { $0 + $1.count }, symbol: red.last?.status,
        label: red.map(\.text).joined(separator: ", ")))
    }
    for status in [GhostexSessionStatus.question, .waiting, .working] {
      if let item = counts.first(where: { $0.status == status }) {
        groups.append(IslandGroup(status: status, count: item.count, label: item.text))
      }
    }
    return groups
  }

  /// The two places of the compact island: one group in the first; two, one in each; three, the first two in
  /// the first and the third in the second; four, two in each. Never more than two in a place, the more urgent first.
  /// One size for both, set by the longest number the places draw and by whether a place holds two groups; a group from
  /// 1000 on draws only a dot and sets no size.
  var limitedPlaces: (first: [IslandGroup], second: [IslandGroup], size: IslandPlaceSize) {
    let groups = colourGroups
    let first = groups.count <= 2 ? 1 : 2
    let digits = groups.filter { $0.count < 1000 }.map { String($0.count).count }.max() ?? 1
    return (
      Array(groups.prefix(first)), Array(groups.dropFirst(first)), IslandPlaceSize(digits: digits, stacked: first > 1))
  }
}
