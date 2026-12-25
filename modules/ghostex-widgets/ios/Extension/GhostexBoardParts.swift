import AppIntents
import SwiftUI
import UIKit
import WidgetKit

// The building blocks every surface of the approved design ("the set" below) shares: colours per appearance, the status
// dot, the header with its counts and the closed `X/N [‹][›]` pager, the rows, the approval card's command lines and
// buttons. Sizes are the set's; every text line sits in a frame of the set's line height, so a surface is exactly as
// tall as the set's.

// MARK: - Geometry tags (audit build only)

#if GHOSTEX_GEOMETRY_AUDIT
  /// A tagged element's frame, read by the geometry audit of the test package; not compiled into the app.
  struct GeometryTag {
    let name: String
    let anchor: Anchor<CGRect>
  }

  struct GeometryTagKey: PreferenceKey {
    static let defaultValue: [GeometryTag] = []
    static func reduce(value: inout [GeometryTag], nextValue: () -> [GeometryTag]) {
      value.append(contentsOf: nextValue())
    }
  }

  /// What a drawn element says, and for a button what a tap runs, with its frame: the tests of the test package read
  /// the text and intent the view actually draws, not only its plan. Not compiled into the app.
  struct GeometryValue {
    let text: String
    let intent: BoardIntent?
    let anchor: Anchor<CGRect>
  }

  struct GeometryValueKey: PreferenceKey {
    static let defaultValue: [GeometryValue] = []
    static func reduce(value: inout [GeometryValue], nextValue: () -> [GeometryValue]) {
      value.append(contentsOf: nextValue())
    }
  }

  /// The App Intent a drawn button hands to the system, with the button's frame: the tests of the test package read
  /// the parameters a tap would run with. Not compiled into the app.
  struct HandedIntent {
    let intent: any AppIntent
    let anchor: Anchor<CGRect>
  }

  struct HandedIntentKey: PreferenceKey {
    static let defaultValue: [HandedIntent] = []
    static func reduce(value: inout [HandedIntent], nextValue: () -> [HandedIntent]) {
      value.append(contentsOf: nextValue())
    }
  }

  extension View {
    /// Names this element, so the audit can compare it with the set's element of that name.
    func gxTag(_ name: String) -> some View {
      transformAnchorPreference(key: GeometryTagKey.self, value: .bounds) { $0.append(GeometryTag(name: name, anchor: $1)) }
    }

    /// Records the text this element draws and, for a button, the intent a tap runs.
    func gxValue(_ text: String, intent: BoardIntent? = nil) -> some View {
      transformAnchorPreference(key: GeometryValueKey.self, value: .bounds) {
        $0.append(GeometryValue(text: text, intent: intent, anchor: $1))
      }
    }

    /// Records the App Intent this button hands to the system.
    func gxHanded(_ intent: any AppIntent) -> some View {
      transformAnchorPreference(key: HandedIntentKey.self, value: .bounds) {
        $0.append(HandedIntent(intent: intent, anchor: $1))
      }
    }
  }
#else
  extension View {
    @inline(__always)
    func gxTag(_ name: String) -> some View { self }

    @inline(__always)
    func gxValue(_ text: String, intent: BoardIntent? = nil) -> some View { self }

    @inline(__always)
    func gxHanded(_ intent: any AppIntent) -> some View { self }
  }
#endif

// MARK: - Colours

/// The set's colour tokens for one appearance.
struct BoardPalette {
  var background: Color
  var text: Color
  var secondary: Color
  var line: Color
  var approval: Color
  var question: Color
  var error: Color
  var waiting: Color
  var working: Color
  var buttonNeutral: Color
  var buttonNeutralBorder: Color
  var buttonPrimary: Color
  var buttonPrimaryInk: Color
  var pagerPill: Color
  var pagerPillBorder: Color
  var pagerLabel: Color
  var bar: Color
  var track: Color
  /// The words of a tapped answer that did not arrive.
  var failed: Color
  /// The words and the line of a button that rests while an answer is under way.
  var restingInk: Color
  var restingLine: Color
  /// How much of the command's colour stays while its answer is under way.
  var restingCommand: Double
  /// Tinted rendering: every dot and agent mark in one grey.
  var markOverride: Color?
  /// Light appearance: the white Codex mark is drawn dark.
  var light: Bool

  func dot(_ status: GhostexSessionStatus) -> Color {
    switch status {
    case .approval: return approval
    case .question: return question
    case .error: return error
    case .finished, .waiting: return waiting
    case .working: return working
    case .idle: return secondary
    }
  }

  func markColor(tint: UInt32) -> Color? {
    if let markOverride { return markOverride }
    if light && tint == 0xFFFFFF { return Color(hex: 0x1C1C1E) }
    return nil
  }

  static let dark = BoardPalette(
    background: Color(hex: 0x0B0B0B), text: Color(hex: 0xFAFAFA), secondary: Color(hex: 0xB5B5B5),
    line: .white.opacity(0.08), approval: Color(hex: 0xEF4444), question: Color(hex: 0xF472B6),
    error: Color(hex: 0xEF4444), waiting: Color(hex: 0x95D7F6), working: Color(hex: 0xC68A06),
    buttonNeutral: .white.opacity(0.14), buttonNeutralBorder: .white.opacity(0.18), buttonPrimary: .white,
    buttonPrimaryInk: Color(hex: 0x0B0B0B), pagerPill: .white.opacity(0.14), pagerPillBorder: .white.opacity(0.18),
    pagerLabel: Color(hex: 0xB5B5B5), bar: Color(hex: 0x7DD3FC), track: .white.opacity(0.10),
    failed: Color(hex: 0xFF7B72), restingInk: .white.opacity(0.38), restingLine: .white.opacity(0.12),
    restingCommand: 0.65, markOverride: nil, light: false)

  static let light = BoardPalette(
    background: .white, text: Color(hex: 0x1C1C1E), secondary: Color(red: 60 / 255, green: 60 / 255, blue: 67 / 255).opacity(0.72),
    line: .black.opacity(0.08), approval: Color(hex: 0xEF4444), question: Color(hex: 0xBE185D),
    error: Color(hex: 0xEF4444), waiting: Color(hex: 0x0369A1), working: Color(hex: 0xB45309),
    buttonNeutral: .black.opacity(0.07), buttonNeutralBorder: .black.opacity(0.16), buttonPrimary: Color(hex: 0x1C1C1E),
    buttonPrimaryInk: .white, pagerPill: .black.opacity(0.07), pagerPillBorder: .black.opacity(0.16),
    pagerLabel: Color(red: 60 / 255, green: 60 / 255, blue: 67 / 255).opacity(0.72), bar: Color(hex: 0x0369A1),
    track: .black.opacity(0.08), failed: Color(hex: 0xC4261D), restingInk: .black.opacity(0.38),
    restingLine: .black.opacity(0.10), restingCommand: 0.8, markOverride: nil, light: true)

  /// Tinted / monochrome: the system tints the widget; status words keep the meaning.
  static let tinted: BoardPalette = {
    var palette = dark
    let grey = Color(hex: 0x9A9A9A)
    palette.background = Color(hex: 0x1F2124)
    palette.approval = grey
    palette.question = grey
    palette.error = grey
    palette.waiting = grey
    palette.working = grey
    palette.bar = grey
    palette.failed = palette.text
    palette.buttonPrimary = Color(hex: 0xD4D4D4)
    palette.buttonPrimaryInk = Color(hex: 0x111111)
    palette.markOverride = grey
    return palette
  }()

  /// The Lock Screen card: white text on the system's material, pager pills at 12 % / 20 %.
  static let lockScreen: BoardPalette = {
    var palette = dark
    palette.background = Color(red: 12 / 255, green: 12 / 255, blue: 14 / 255).opacity(0.74)
    palette.text = .white
    palette.secondary = .white.opacity(0.72)
    palette.pagerPill = .white.opacity(0.12)
    palette.pagerPillBorder = .white.opacity(0.20)
    palette.pagerLabel = .white.opacity(0.72)
    return palette
  }()

  /// The Dynamic Island: black, text `#fafafa`, pager like the Lock Screen.
  static let island: BoardPalette = {
    var palette = lockScreen
    palette.background = .black
    palette.text = Color(hex: 0xFAFAFA)
    return palette
  }()
}

extension Color {
  init(hex: UInt32) {
    self.init(
      red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
  }
}

// MARK: - Text

/// One line of text in a frame of the set's line height. No text on a widget, the Lock Screen or the expanded island is
/// smaller than 11 pt; only the compact island's numbers are, where their circle leaves no more room.
struct BoardLine: View {
  let text: String
  let size: CGFloat
  let weight: Font.Weight
  let lineHeight: CGFloat
  let color: Color
  /// Tabular digits (`font-variant-numeric: tabular-nums` of the set's surfaces).
  let tabular: Bool

  init(
    _ text: String, size: CGFloat, weight: Font.Weight = .regular, lineHeight: CGFloat, color: Color, tabular: Bool = true
  ) {
    self.text = text
    self.size = size
    self.weight = weight
    self.lineHeight = lineHeight
    self.color = color
    self.tabular = tabular
  }

  var body: some View {
    Text(text)
      .font(.system(size: size, weight: weight))
      .monospacedDigit(tabular)
      .foregroundStyle(color)
      .lineLimit(1)
      .truncationMode(.tail)
      .frame(height: lineHeight)
      .gxValue(text)
  }
}

extension View {
  @ViewBuilder
  fileprivate func monospacedDigit(_ on: Bool) -> some View {
    if on { monospacedDigit() } else { self }
  }
}

/// A card's text split into the lines and parts its text area holds (`GhostexCommandParts`), measured with the system
/// font the card draws it in (`BoardLine`: tabular digits).
enum CommandLayout {
  static func parts(_ command: String, size: CGFloat, width: CGFloat, room: GhostexCommandRoom) -> [[GhostexCommandLine]] {
    let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .regular)
    return GhostexCommandParts(command: command, width: Double(width)) {
      Double(($0 as NSString).size(withAttributes: [.font: font]).width)
    }.parts(room)
  }

  /// The lines `part` of a card's text area shows for `session`: of its command, or, on the "Terminal view" card,
  /// `terminalHint`, wrapped as a command is.
  static func cardLines(
    _ session: GhostexBoardSession, part: Int, size: CGFloat, width: CGFloat, room: GhostexCommandRoom,
    terminalHint: String = TerminalCard.hint
  ) -> [GhostexCommandLine] {
    if session.hasTerminalCard {
      return parts(terminalHint, size: size, width: width, room: GhostexCommandRoom(lines: 8, start: 0))[0]
    }
    let parts = parts(session.approval?.shownText ?? "", size: size, width: width, room: room)
    return parts[min(part, parts.count - 1)]
  }
}

// MARK: - Marks and dots

/// Where the asset catalog is: the extension's own bundle, or the test package's resources in the audit build.
enum BoardAssets {
  #if GHOSTEX_GEOMETRY_AUDIT
    static let bundle: Bundle = .module
  #else
    static let bundle: Bundle = .main
  #endif
}

struct GhostexLogo: View {
  let size: CGFloat
  var radius: CGFloat? = nil

  var body: some View {
    Image("GhostexMark", bundle: BoardAssets.bundle)
      .resizable()
      .frame(width: size, height: size)
      .clipShape(RoundedRectangle(cornerRadius: radius ?? size / 4, style: .continuous))
      .accessibilityLabel(Text("Ghostex"))
      .gxTag("gx")
  }
}

struct StatusDot: View {
  let color: Color
  let size: CGFloat
  var offsetY: CGFloat = 0

  var body: some View {
    Circle().fill(color).frame(width: size, height: size).offset(y: offsetY).accessibilityHidden(true).gxTag("dot")
  }
}

// MARK: - Header counts

/// The type of a header's counts on one surface.
struct CountStyle {
  var size: CGFloat
  var lineHeight: CGFloat
  var dot: CGFloat
  var dotOffset: CGFloat
  var innerGap: CGFloat
  /// Gap between counts: with words (and the `·` between them), and numbers only.
  var gapWords: CGFloat
  var gapNumbers: CGFloat
  /// The `·` inherits the surface's font: 15 pt normal line height on widgets, 11 pt where the set sets it.
  var separatorSize: CGFloat
  var separatorLineHeight: CGFloat

  static let small = CountStyle(
    size: 11, lineHeight: 12, dot: 5.5, dotOffset: 1, innerGap: 1.5, gapWords: 2.5, gapNumbers: 3,
    separatorSize: 11, separatorLineHeight: 12)
  static let regular = CountStyle(
    size: 11, lineHeight: 14, dot: 7, dotOffset: 0.75, innerGap: 3, gapWords: 3, gapNumbers: 3,
    separatorSize: 15, separatorLineHeight: 18)
  static let lock = CountStyle(
    size: 11, lineHeight: 14, dot: 7, dotOffset: 0.75, innerGap: 3, gapWords: 3, gapNumbers: 6,
    separatorSize: 11, separatorLineHeight: 14)
  /// The expanded island: the `·` has the island's 15 pt on a 22.5 pt line.
  static let island = CountStyle(
    size: 11, lineHeight: 14, dot: 7, dotOffset: 0.75, innerGap: 3, gapWords: 3, gapNumbers: 6,
    separatorSize: 15, separatorLineHeight: 22.5)
}

struct HeaderCounts: View {
  let counts: [GhostexCountGroup]
  /// Nil: with words where all of them fit the room beside the pager, whatever its label says, else numbers only.
  var words: Bool? = nil
  let style: CountStyle
  let palette: BoardPalette

  /// Kept free between the last word and the pager.
  private static let clearance: CGFloat = 4

  var body: some View {
    Group {
      if let words {
        line(words: words)
      } else {
        ViewThatFits(in: .horizontal) {
          line(words: true).padding(.trailing, Self.clearance)
          line(words: false)
        }
      }
    }
    // The counts take the header's free room and clip there.
    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    .clipped()
    .gxTag("hcounts")
  }

  private func line(words: Bool) -> some View {
    HStack(spacing: words ? style.gapWords : style.gapNumbers) {
      ForEach(Array(counts.enumerated()), id: \.offset) { offset, item in
        if words && offset > 0 {
          BoardLine("·", size: style.separatorSize, lineHeight: style.separatorLineHeight, color: palette.text)
            .accessibilityHidden(true)
        }
        HStack(spacing: style.innerGap) {
          StatusDot(color: palette.dot(item.status), size: style.dot, offsetY: style.dotOffset)
          if words {
            ForEach(Array(item.parts.enumerated()), id: \.offset) { index, part in
              number(part.count)
              BoardLine(
                index + 1 < item.parts.count ? "\(part.status.word)," : part.status.word, size: style.size,
                weight: .medium, lineHeight: style.lineHeight, color: palette.text)
                .fixedSize()
            }
          } else {
            number(item.count)
          }
        }
        .gxTag("hc")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(item.text))
      }
    }
    .fixedSize()
  }

  private func number(_ count: Int) -> some View {
    BoardLine("\(count)", size: style.size, weight: .bold, lineHeight: style.lineHeight, color: palette.text).fixedSize()
  }

  /// The width of the numbers alone, as `line(words: false)` draws them.
  static func numbersWidth(_ counts: [GhostexCountGroup], style: CountStyle, scale: CGFloat) -> CGFloat {
    let font = UIFont.monospacedDigitSystemFont(ofSize: style.size, weight: .bold)
    return counts.reduce(style.gapNumbers * CGFloat(max(0, counts.count - 1))) {
      $0 + style.dot + style.innerGap + drawnWidth("\($1.count)", font: font, scale: scale)
    }
  }
}

/// The room a line of text takes: SwiftUI rounds it up to whole pixels.
private func drawnWidth(_ text: String, font: UIFont, scale: CGFloat) -> CGFloat {
  ((text as NSString).size(withAttributes: [.font: font]).width * scale).rounded(.up) / scale
}

/// "No agent is working or waiting." with today's check in a circle.
struct NoneLine: View {
  enum Form { case column, wide, header }
  let form: Form
  let palette: BoardPalette

  var body: some View {
    switch form {
    case .column:
      VStack(spacing: 6) {
        CheckGlyph(size: 17, color: palette.secondary)
        Text("No agent is working or waiting.")
          .font(.system(size: 13)).foregroundStyle(palette.secondary).multilineTextAlignment(.center)
          .lineSpacing(17 - UIFont.systemFont(ofSize: 13).lineHeight)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .gxTag("none")
    case .wide:
      HStack(spacing: 6) {
        CheckGlyph(size: 17, color: palette.secondary)
        BoardLine("No agent is working or waiting.", size: 13, lineHeight: 17, color: palette.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .gxTag("none")
    case .header:
      HStack(spacing: 4) {
        CheckGlyph(size: 12, color: palette.secondary)
        BoardLine("No agent is working or waiting.", size: 11, lineHeight: 12.5, color: palette.secondary)
      }
      .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
      .gxTag("none-hdr")
    }
  }
}

struct CheckGlyph: View {
  let size: CGFloat
  let color: Color

  var body: some View {
    Image(systemName: "checkmark.circle").font(.system(size: size * 0.82, weight: .semibold))
      .foregroundStyle(color).frame(width: size, height: size).accessibilityHidden(true)
  }
}

// MARK: - Pager

/// Where a tap on ‹, › or a button goes: the widget's own pager file, one Live Activity, or nowhere (the geometry
/// audit and previews, which draw the controls as iOS 17 shows them).
enum BoardActions {
  case widget(family: String)
  /// The Live Activity this view draws (`ActivityViewContext.activityID`): a page tap updates exactly that activity.
  case activity(id: String)
  case preview

  /// The surface draws its controls (pager arrows, Approve/Deny, "See part"): only where a tap can run them, iOS 17
  /// with its interactive widgets and Live Activities; on iOS 16 nothing is drawn that looks tappable. The preview
  /// draws them as iOS 17 does.
  var controls: Bool {
    if case .preview = self { return true }
    if #available(iOS 17.0, *) { return true }
    return false
  }

  /// A tap runs an intent.
  var interactive: Bool {
    if case .preview = self { return false }
    return controls
  }

  /// The widget's size as its pager keeps it; nil on the Live Activity.
  var family: String? {
    if case .widget(let family) = self { return family }
    return nil
  }
}

/// The pager's sizes: its label, the arrows' pills and their tap areas.
struct PagerStyle {
  var labelSize: CGFloat
  var labelLineHeight: CGFloat
  var gap: CGFloat
  var slot: CGSize
  var radius: CGFloat
  var glyphSize: CGFloat
  var previousTap: CGSize
  var nextTap: CGSize
  /// The set's small pager label draws its digits proportionally; tabular ones would take the counts' room.
  var tabularLabel = true

  static let small = PagerStyle(
    labelSize: 11, labelLineHeight: 12, gap: 2, slot: CGSize(width: 16, height: 15), radius: 5, glyphSize: 11,
    previousTap: CGSize(width: 22, height: 29), nextTap: CGSize(width: 22, height: 29), tabularLabel: false)
  static let widget = PagerStyle(
    labelSize: 11, labelLineHeight: 14, gap: 3, slot: CGSize(width: 22, height: 18), radius: 6, glyphSize: 12,
    previousTap: CGSize(width: 44, height: 44), nextTap: CGSize(width: 34, height: 44))
  static let card = PagerStyle(
    labelSize: 11, labelLineHeight: 14, gap: 3, slot: CGSize(width: 22, height: 18), radius: 6, glyphSize: 12,
    previousTap: CGSize(width: 44, height: 44), nextTap: CGSize(width: 36, height: 44))
}

struct PagerView: View {
  let pager: GhostexPager
  let style: PagerStyle
  let palette: BoardPalette
  let actions: BoardActions

  var body: some View {
    HStack(spacing: style.gap) {
      if let label = pager.label {
        BoardLine(label, size: style.labelSize, weight: .semibold, lineHeight: style.labelLineHeight,
          color: palette.pagerLabel, tabular: style.tabularLabel)
          .fixedSize()
          .gxTag("p-lbl")
          .padding(.trailing, 1)
          .accessibilityLabel(Text(pager.spokenLabel ?? label))
      }
      // iOS 16 runs no tap here: the label still says which page of how many shows, no arrow suggests paging.
      if actions.controls {
        slot("‹", pager.previous, tap: style.previousTap, alignment: .topTrailing, name: "prev")
        slot("›", pager.next, tap: style.nextTap, alignment: .topLeading, name: "next")
      }
    }
    .fixedSize()
    .gxTag("wpager")
  }

  /// The width `pager` is drawn with where its arrows are.
  static func width(_ pager: GhostexPager, style: PagerStyle, scale: CGFloat) -> CGFloat {
    let arrows = 2 * style.slot.width + style.gap
    guard let label = pager.label else { return arrows }
    let font = style.tabularLabel
      ? UIFont.monospacedDigitSystemFont(ofSize: style.labelSize, weight: .semibold)
      : UIFont.systemFont(ofSize: style.labelSize, weight: .semibold)
    return drawnWidth(label, font: font, scale: scale) + 1 + style.gap + arrows
  }

  private func slot(_ glyph: String, _ step: GhostexPager.Step?, tap: CGSize, alignment: Alignment, name: String)
    -> some View
  {
    let enabled = step != nil
    let shape = RoundedRectangle(cornerRadius: style.radius, style: .continuous)
    return Text(glyph)
      .font(.system(size: style.glyphSize, weight: .bold))
      .foregroundStyle(enabled ? palette.text : palette.secondary)
      .frame(width: style.slot.width, height: style.slot.height)
      .background(shape.fill(enabled ? palette.pagerPill : .clear))
      .overlay(shape.strokeBorder(enabled ? palette.pagerPillBorder : palette.line, lineWidth: 1))
      .opacity(enabled ? 1 : 0.28)
      .gxTag("p-pill-\(name)")
      .accessibilityHidden(true)
      .overlay(alignment: alignment) {
        // The tap area adds no layout size (the set's overlay hit boxes), 7 pt above the pill's top.
        TapTarget(actions: actions, intent: step.map { .show($0.place) }, label: step?.spoken ?? "")
          .frame(width: tap.width, height: tap.height)
          .offset(y: -7)
          .gxTag("p-ov-\(name)")
      }
  }
}

/// What a button does.
enum BoardIntent: Equatable {
  case show(GhostexPlace)
  case answer(GhostexApprovalRequest, GhostexBoardSession, approve: Bool)
  /// Opens the app at this link, as a row's tap does (the "Terminal view" button).
  case open(URL)
}

/// The "Terminal view" card's words, the approved mockup's: why there are no Approve or Deny (in the command's place
/// and style) and its one button, which opens the session's terminal (`view=terminal`).
enum TerminalCard {
  static let hint = "No Approve or Deny for this request.\n" + shortHint
  /// Where the counts leave the card one line (the expanded island) or both would cut its button (the small widget).
  static let shortHint = "Answer it in the session's terminal."
  static let button = "Terminal view"
}

/// An invisible tap area running `intent` (iOS 17 interactive widgets and Live Activities); without one it does nothing.
struct TapTarget: View {
  let actions: BoardActions
  let intent: BoardIntent?
  let label: String

  var body: some View {
    if let intent, actions.interactive, #available(iOS 17.0, *) {
      IntentButton(actions: actions, intent: intent) { Color.clear.contentShape(Rectangle()) }
        .accessibilityLabel(Text(label))
    } else {
      Color.clear.accessibilityHidden(true)
    }
  }
}

extension GhostexPlace {
  /// The place as an arrow hands it on; nil, with a line in the log, when it cannot be written: that arrow is not drawn.
  /// The line names only the kind of the error, as its text could hold the session the place names.
  fileprivate var handedText: String? {
    do {
      return try text
    } catch {
      NSLog("GhostexWidgets: an arrow's place could not be written, the arrow is left out: %@", "\(type(of: error))")
      return nil
    }
  }
}

@available(iOS 17.0, *)
struct IntentButton<Label: View>: View {
  let actions: BoardActions
  let intent: BoardIntent
  @ViewBuilder let label: () -> Label

  var body: some View {
    switch (actions, intent) {
    case (.widget(let family), .show(let place)):
      if let text = place.handedText {
        let handed = GhostexWidgetPageIntent(family: family, place: text)
        Button(intent: handed, label: label).buttonStyle(.plain).gxHanded(handed)
      }
    case (.activity(let id), .show(let place)):
      if let text = place.handedText {
        let handed = GhostexActivityPageIntent(activityID: id, place: text)
        Button(intent: handed, label: label).buttonStyle(.plain).gxHanded(handed)
      }
    case (_, .answer(let request, let session, let approve)):
      let handed = GhostexAnswerIntent(request: request, session: session, approve: approve, family: actions.family)
      Button(intent: handed, label: label).buttonStyle(.plain).gxHanded(handed)
    case (_, .open(let url)):
      Link(destination: url, label: label)
    case (.preview, .show):
      label()
    }
  }
}

// MARK: - Buttons

/// "See part 2/4 ›" / Deny / Approve: a tap area of at least 44 pt with the pill inside.
struct CardButtons: View {
  struct Style {
    var buttonHeight: CGFloat = 32
    var fontSize: CGFloat = 12.5
    var lineHeight: CGFloat = 16
    var padTop: CGFloat = 6
    var padBottom: CGFloat = 6
    var gap: CGFloat = 6
    /// Free on both sides of a title inside its pill.
    var padSides: CGFloat = 8
    /// The button that reads on stands beside Deny and Approve; false where it stands beside the name (`PartButton`).
    var readsOn = true

    /// "Approve" takes 48.5 pt; on the smallest widget (141 pt) the pill is 58.5 pt wide, so 6 pt at its sides cut it.
    static let small = Style(fontSize: 12, lineHeight: 14, padSides: 4, readsOn: false)
    /// Under a `FailureLine`: the buttons stand 3 pt lower, their tap area stays.
    static let smallFailed = Style(fontSize: 12, lineHeight: 14, padTop: 9, padBottom: 3, padSides: 4, readsOn: false)
    static let regular = Style()
    static let medium = Style(padTop: 4, padBottom: 4)
    static let island = Style(padTop: 4, padBottom: 2)
  }

  let page: GhostexBoardPage
  let style: Style
  let palette: BoardPalette
  let actions: BoardActions

  /// A button's look: only a line for the one that answers nothing, grey for Deny, white for Approve, and pale for the
  /// one not tapped while the other's answer is under way.
  enum Look { case outline, neutral, primary, resting }

  /// One button of a card: its title, its look, what a tap runs and what VoiceOver reads (nil: the title).
  struct Choice: Equatable {
    let title: String
    let look: Look
    let intent: BoardIntent
    var spoken: String? = nil
  }

  /// The buttons of `page`. None unless it is an approval card whose request
  /// offers buttons (its text and exact buttons from the app's own data); then the one that reads on in a long command,
  /// Deny and Approve, on every part alike: an answer is for the whole command and names the request and the command the
  /// card shows. The "Terminal view" card has its one neutral button, which opens the session's terminal.
  /// While an answer is under way Deny and Approve rest: a tap shows the same page again, so it neither sends a second
  /// answer nor opens the app, as a tap beside the buttons does.
  static func choices(for page: GhostexBoardPage) -> [Choice] {
    guard case let .approval(session, _, _, part, _, _) = page else { return [] }
    if session.hasTerminalCard, let link = session.terminalLink {
      return [Choice(title: TerminalCard.button, look: .neutral, intent: .open(link))]
    }
    guard let request = session.approval, request.offersButtons else { return [] }
    let readOn = page.readOn.map {
      Choice(title: $0.title, look: .outline, intent: .show($0.place), spoken: $0.spoken)
    }
    if let answer = session.answer, answer.state == .sending {
      let stay = BoardIntent.show(.card(GhostexCardKey(session), part: part))
      return (readOn.map { [$0] } ?? []) + [
        Choice(
          title: "Deny", look: answer.approve ? .resting : .neutral, intent: stay, spoken: "Deny, not available"),
        Choice(
          title: "Approve", look: answer.approve ? .primary : .resting, intent: stay, spoken: "Approve, not available"),
      ]
    }
    return (readOn.map { [$0] } ?? []) + [
      Choice(title: "Deny", look: .neutral, intent: .answer(request, session, approve: false)),
      Choice(title: "Approve", look: .primary, intent: .answer(request, session, approve: true)),
    ]
  }

  var body: some View {
    let choices = Self.choices(for: page).filter { style.readsOn || $0.look != .outline }
    if !choices.isEmpty {
      HStack(spacing: style.gap) {
        ForEach(Array(choices.enumerated()), id: \.offset) { _, choice in
          button(choice).gxTag("btn-hit")
        }
      }
      .gxTag("ab-actions")
    }
  }

  /// The least width of the button that reads on.
  private static let readOnWidth: CGFloat = 114

  /// The longest title the button that reads on has on any part of this command: it keeps that width, so Deny and
  /// Approve stay where they are while paging through the parts.
  private var widestReadOn: String {
    guard case let .approval(_, _, _, _, parts, _) = page else { return "" }
    return "See part \(parts)/\(parts) ›"
  }

  private func label(_ title: String) -> some View {
    Text(title).font(.system(size: style.fontSize, weight: .semibold)).monospacedDigit().lineLimit(1)
  }

  @ViewBuilder
  private func button(_ choice: Choice) -> some View {
    let title = choice.title
    let pill = Capsule(style: .continuous)
    let fill: Color = {
      switch choice.look {
      case .outline, .resting: return .clear
      case .neutral: return palette.buttonNeutral
      case .primary: return palette.buttonPrimary
      }
    }()
    let ink: Color = {
      switch choice.look {
      case .primary: return palette.buttonPrimaryInk
      case .resting: return palette.restingInk
      case .outline, .neutral: return palette.text
      }
    }()
    let line: Color = {
      switch choice.look {
      case .primary: return .clear
      case .resting: return palette.restingLine
      case .outline, .neutral: return palette.buttonNeutralBorder
      }
    }()
    let face = ZStack {
      if choice.look == .outline { label(widestReadOn).fixedSize().hidden().accessibilityHidden(true) }
      label(title)
    }
    .foregroundStyle(ink)
    .padding(.horizontal, style.padSides)
    .frame(minWidth: choice.look == .outline ? Self.readOnWidth : nil, maxWidth: choice.look == .outline ? nil : .infinity)
    .frame(height: style.buttonHeight)
    .background(pill.fill(fill))
    .overlay(pill.strokeBorder(line, lineWidth: 1))
    .gxTag("btn")
    VStack(spacing: 0) { face }
      .padding(.top, style.padTop)
      .padding(.bottom, style.padBottom)
      .frame(maxWidth: choice.look == .outline ? nil : .infinity, minHeight: 44)
      .contentShape(Rectangle())
      .modifier(CardButtonAction(actions: actions, intent: choice.intent, title: title, spoken: choice.spoken ?? title))
  }
}

/// "Not sent: Approve" or "No reply: Deny", between a card's command and its buttons. Only words: a tap on them counts for
/// what lies under them.
struct FailureLine: View {
  static let height: CGFloat = 13

  let answer: GhostexTappedAnswer
  let palette: BoardPalette

  var body: some View {
    BoardLine(
      "\(answer.word): \(answer.choice)", size: 11, weight: .semibold, lineHeight: Self.height, color: palette.failed)
      .gxTag("ab-failed")
      .allowsHitTesting(false)
  }
}

extension View {
  /// The `FailureLine` of `answer` behind a widget card's buttons, taking no room of its own: its last `reach` points
  /// lie in the buttons' tap area, whose upper edge is empty; below zero it ends that far above it. VoiceOver reads it
  /// before the buttons.
  func failureLine(_ answer: GhostexTappedAnswer?, reach: CGFloat, palette: BoardPalette) -> some View {
    background(alignment: .topLeading) {
      if let answer {
        FailureLine(answer: answer, palette: palette)
          .fixedSize()
          .offset(y: reach - FailureLine.height)
          .accessibilitySortPriority(1)
      }
    }
  }
}

/// The small widget's button that reads on in a long command, beside the session's name: it also says which part shows.
/// It looks like the header's arrows and takes no more height than the name's line.
struct PartButton: View {
  let readOn: GhostexReadOn
  let palette: BoardPalette
  let actions: BoardActions

  /// The button as drawn, without its tap area.
  var face: some View {
    let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
    return BoardLine(readOn.badge, size: 11, weight: .semibold, lineHeight: 13, color: palette.text)
      .fixedSize()
      .padding(.horizontal, 6)
      .frame(height: 17)
      .background(shape.fill(palette.pagerPill))
      .overlay(shape.strokeBorder(palette.pagerPillBorder, lineWidth: 1))
      .gxTag("sa-part")
      .padding(.vertical, -2)
  }

  var body: some View {
    face
      .accessibilityHidden(true)
      .overlay {
        // Reaches past the button, down to the command's first lines and out to the card's edge.
        let part = readOn.badge.trimmingCharacters(in: CharacterSet(charactersIn: "‹› "))
        TapTarget(actions: actions, intent: .show(readOn.place), label: "\(part), \(readOn.spoken)")
          .padding(EdgeInsets(top: -5, leading: -5, bottom: -12, trailing: -10))
          .gxTag("sa-part-tap")
      }
  }
}

/// Wraps a card button's face in its intent.
private struct CardButtonAction: ViewModifier {
  let actions: BoardActions
  let intent: BoardIntent
  let title: String
  let spoken: String

  func body(content: Content) -> some View {
    let face = content.gxValue(title, intent: intent)
    if actions.interactive, #available(iOS 17.0, *) {
      return AnyView(IntentButton(actions: actions, intent: intent) { face }.accessibilityLabel(Text(spoken)))
    }
    return AnyView(face)
  }
}

private struct BoardTerminalCardsKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// The widget shows the "Terminal view" card: only as its approved pictures show it, in full colour on the widget's
  /// own background (`StatusWidgetView`). StandBy and the tinted Home Screen have no approved picture of it, so there
  /// such an approval stays a "Needs you" row, as before.
  var boardTerminalCards: Bool {
    get { self[BoardTerminalCardsKey.self] }
    set { self[BoardTerminalCardsKey.self] = newValue }
  }
}

// MARK: - Times

enum BoardTime {
  /// "1h" of an elapsed "1h 20m".
  static func hours(_ elapsed: String) -> String { String(elapsed.prefix { $0 != " " }) }

  /// "11m", "1h 1m"; nil without a start (a session whose computer sends no time for it).
  static func elapsed(from start: Date?, to end: Date) -> String? {
    guard let start else { return nil }
    let minutes = max(0, Int(end.timeIntervalSince(start) / 60))
    return minutes >= 60 ? "\(minutes / 60)h \(minutes % 60)m" : "\(minutes)m"
  }

  /// The phone's locale and time zone; the geometry audit sets the set's 24-hour clock ("10:42").
  static var locale = Locale.autoupdatingCurrent
  static var timeZone = TimeZone.autoupdatingCurrent

  /// "10:42" in the phone's clock format.
  static func clock(_ date: Date) -> String {
    var style = Date.FormatStyle.dateTime.hour().minute()
    style.locale = locale
    style.timeZone = timeZone
    return date.formatted(style)
  }

  /// "Updated 10:42", "Laptop: Updated 10:24", each with " · Approvals paused" while approvals pause.
  static func footer(host: String?, time: Date, paused: Bool, compact: Bool) -> String {
    let clock = clock(time)
    if compact, let host { return paused ? "\(host) \(clock) · paused" : "\(host) \(clock)" }
    let prefix = host.map { "\($0): Updated" } ?? "Updated"
    if paused { return compact ? "\(prefix) \(clock) · paused" : "\(prefix) \(clock) · Approvals paused" }
    return "\(prefix) \(clock)"
  }

  /// The footer of `board` while its data, or a computer's, is old; nil while it is current. It adds "Approvals paused"
  /// only where the surface has answer buttons to pause (`controls`) and an approval waits on the old data, or `held`: one
  /// without a card on current data.
  static func staleFooter(_ board: GhostexBoard, controls: Bool, compact: Bool, held: Bool = false) -> String? {
    guard let footer = board.staleFooter else { return nil }
    let approvals = board.isStale
      ? board.counts[.approval, default: 0] > 0 : board.active.contains { $0.status == .approval && $0.lastKnown }
    return Self.footer(host: footer.host, time: footer.time, paused: controls && (approvals || held), compact: compact)
  }
}
