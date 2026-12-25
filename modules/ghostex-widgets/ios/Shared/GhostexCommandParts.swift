import Foundation

/// One line of a card's text area: text of the command, on part 1 of a long one also the counted gap before its end.
public struct GhostexCommandLine: Hashable, Sendable {
  /// "… 209 characters hidden …"; nil on a line without a gap.
  public var gap: String?
  public var text: String

  public init(gap: String? = nil, text: String) {
    self.gap = gap
    self.text = text
  }
}

/// What a surface's text area holds of a command.
public struct GhostexCommandRoom: Hashable, Sendable {
  /// Lines on every part.
  public var lines: Int
  /// Lines of the command's start on part 1 of a long one, before the gap and the command's end. 0: no room for them, so
  /// part 1 is cut like every other part.
  public var start: Int
  /// The gap takes a line of its own and the end the next one; else both share one line.
  public var endOnOwnLine: Bool

  public init(lines: Int, start: Int, endOnOwnLine: Bool = false) {
    self.lines = max(1, lines)
    self.start = max(0, start)
    self.endOnOwnLine = endOnOwnLine
  }
}

/// A command split into the lines and parts a text area `width` wide holds. A command that fits is one part. Of a
/// longer one part 1 shows its start, how many characters are left out and its real end; part 2 goes on right after that
/// start, and every part but the last ends with "…". The parts together carry every character but the blanks and line
/// breaks a line ends at.
public struct GhostexCommandParts {
  /// A line of the command and where the text after it goes on.
  struct Line {
    let range: Range<String.Index>
    let next: String.Index
  }

  private static let cutMark = " …"
  /// How far a gap on a line of its own may reach into the card's margin before it says less.
  private static let gapOverhang = 6.0

  let command: String
  let width: Double
  /// The width of a text in the font the card draws it in.
  let measure: (String) -> Double

  public init(command: String, width: Double, measure: @escaping (String) -> Double) {
    self.command = command
    self.width = width
    self.measure = measure
  }

  public func parts(_ room: GhostexCommandRoom) -> [[GhostexCommandLine]] {
    let first = lines(from: command.startIndex, limit: room.lines + 1)
    guard first.count > room.lines else { return [first.map(shown)] }
    var parts: [[GhostexCommandLine]] = []
    var at = command.startIndex
    if room.start > 0 {
      let start = first.prefix(room.start)
      at = start[start.endIndex - 1].next
      parts.append(start.map(shown) + gapAndEnd(from: at, onOwnLine: room.endOnOwnLine))
    }
    while true {
      let following = lines(from: at, limit: room.lines + 1)
      guard following.count > room.lines else { return parts + [following.map(shown)] }
      let last = cut(following[room.lines - 1])
      let text = String(command[last.range])
      parts.append(
        following.prefix(room.lines - 1).map(shown)
          + [GhostexCommandLine(text: text.isEmpty ? "…" : text + Self.cutMark)])
      at = last.next
    }
  }

  private func shown(_ line: Line) -> GhostexCommandLine { GhostexCommandLine(text: String(command[line.range])) }

  // MARK: - Lines

  /// Up to `limit` lines from `start` on. A line ends at a line break, else at the last blank that fits, else inside a
  /// word wider than the line. The blanks and the break it ends at belong to no line; other blanks stay.
  func lines(from start: String.Index, limit: Int) -> [Line] {
    var lines: [Line] = []
    var at = start
    while lines.count < limit {
      let end = command[at...].firstIndex(where: \.isNewline) ?? command.endIndex
      let fitting = fittingEnd(of: command[at..<end])
      if command[fitting..<end].allSatisfy(Self.isBlank) {
        let next = end < command.endIndex ? command.index(after: end) : end
        lines.append(Line(range: at..<fitting, next: next))
        if end == command.endIndex { return lines }
        at = next
        continue
      }
      var stop = fitting
      if !Self.isBlank(command[fitting]), let blank = command[at..<fitting].lastIndex(where: Self.isBlank),
        command[at..<blank].contains(where: { !Self.isBlank($0) })
      {
        stop = blank
      }
      let next = command[stop..<end].firstIndex { !Self.isBlank($0) } ?? end
      while stop > at, Self.isBlank(command[command.index(before: stop)]) { stop = command.index(before: stop) }
      lines.append(Line(range: at..<stop, next: next))
      at = next
    }
    return lines
  }

  /// The end of the longest start of `text` that fits the width; at least one character, so every line goes on. Doubles
  /// and then halves the length instead of measuring each one: a command can have thousands of characters.
  private func fittingEnd(of text: Substring) -> String.Index {
    guard !text.isEmpty else { return text.endIndex }
    func end(_ length: Int) -> String.Index {
      text.index(text.startIndex, offsetBy: length, limitedBy: text.endIndex) ?? text.endIndex
    }
    func fits(_ length: Int) -> Bool { measure(String(text[..<end(length)])) <= width }
    var low = 1
    var high = 2
    while fits(high) {
      if end(high) == text.endIndex { return text.endIndex }
      low = high
      high *= 2
    }
    while high - low > 1 {
      let middle = (low + high) / 2
      if fits(middle) { low = middle } else { high = middle }
    }
    return end(low)
  }

  /// `line` without its last words, or inside its only word, until "…" fits behind it.
  private func cut(_ line: Line) -> Line {
    let start = line.range.lowerBound
    func fits(_ end: String.Index) -> Bool { measure(String(command[start..<end]) + Self.cutMark) <= width }
    var end = line.range.upperBound
    if line.range.isEmpty || fits(end) { return line }
    while !fits(end) {
      guard let blank = command[start..<end].lastIndex(where: Self.isBlank),
        let word = command[start..<blank].lastIndex(where: { !Self.isBlank($0) })
      else { break }
      end = command.index(after: word)
    }
    while !fits(end), command.index(after: start) < end { end = command.index(before: end) }
    let next = command[end..<line.next].firstIndex { !Self.isBlank($0) } ?? line.next
    return Line(range: start..<end, next: next)
  }

  // MARK: - Gap and end

  /// What stands after the command's start on part 1: the count of the characters part 1 leaves out, and the last text
  /// that shows, as many whole words of its line as fit. Blank lines at the very end count as left out.
  private func gapAndEnd(from start: String.Index, onOwnLine: Bool) -> [GhostexCommandLine] {
    let rest = command[start...]
    guard let last = rest.lastIndex(where: { !$0.isWhitespace }) else {
      return [GhostexCommandLine(gap: Self.gap(rest.count), text: "")]
    }
    let end = command.index(after: last)
    // Text of two lines never stands in one, so the end stays in its line.
    let line = command[start..<end].lastIndex(where: \.isNewline).map { command.index(after: $0) } ?? start
    let room = onOwnLine ? width : width - measure(Self.gap(rest.count) + " ")
    func fits(_ from: String.Index) -> Bool { measure(String(command[from..<end])) <= room }

    var from = end
    while from > line, let before = command[line..<from].lastIndex(where: { !Self.isBlank($0) }) {
      let word = command[line..<before].lastIndex(where: Self.isBlank).map { command.index(after: $0) } ?? line
      guard fits(word) else { break }
      from = word
    }
    if from == end {
      // Not even the last word fits: its last characters.
      from = last
      while from > line, fits(command.index(before: from)) { from = command.index(before: from) }
    }

    // The one blank or break before the end is drawn as the space or the line change there.
    var missing = command[start..<from]
    if let blank = missing.last, blank.isWhitespace { missing = missing.dropLast() }
    let count = missing.count + command[end...].count
    let gap =
      !onOwnLine || measure(Self.gap(count)) <= width + Self.gapOverhang ? Self.gap(count) : "… \(count) hidden …"
    let text = String(command[from..<end])
    return onOwnLine
      ? [GhostexCommandLine(gap: gap, text: ""), GhostexCommandLine(text: text)] : [GhostexCommandLine(gap: gap, text: text)]
  }

  private static func gap(_ count: Int) -> String {
    "… \(count) \(count == 1 ? "character" : "characters") hidden …"
  }

  private static func isBlank(_ character: Character) -> Bool { character == " " || character == "\t" }
}
