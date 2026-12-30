import Foundation

/// The outcome of a background push as the app reports it; `GhostexPushCentre` maps it to UIKit's fetch result.
enum GhostexFetchResult: String {
  case newData
  case noData
  case failed
}

/// What waits for the app's JavaScript side, bound to the JavaScript context (the module instance) it was handed to:
/// taps that came before any context listened, pushes in front waiting for an answer, and background pushes waiting
/// for their outcome, each with its deadline.
///
/// - A context counts only while it is the attached one: events, answers, reads of what waits and detaching from an
///   older context after a reload has attached a newer one change nothing.
/// - A context's part ends when it is detached or a newer context is attached, whichever comes first: what it was
///   asked and can no longer answer is answered then (a push in front shows as it came, a background push it took
///   fails). A background push no context took yet waits for the next one, within its deadline. Taps and a device
///   token that came before any context listened stay buffered for the next one.
/// - What waits is handed out once: to the context that takes it, or with the report that its listener counts.
/// - Every answer, deadline and end of a context's part settles each item once and cancels its deadline.
///
/// Callbacks run outside the lock. Kept free of UIKit and Expo so it is tested on its own.
final class GhostexPushLedger: @unchecked Sendable {
  /// Runs a deadline after the given seconds; the item is cancelled once its push is settled.
  private let schedule: (TimeInterval, DispatchWorkItem) -> Void
  private let foregroundSeconds: TimeInterval
  private let backgroundSeconds: TimeInterval
  private let lock = NSLock()

  private weak var context: AnyObject?
  private var observed: Set<String> = []
  private var pendingTaps: [(event: String, tap: [String: Any])] = []
  /// Per event of which only the latest counts (the device token), the one that came while it had no listener.
  private var pendingLatest: [String: [String: Any]] = [:]
  private var foreground: [String: Waiter<Bool>] = [:]
  private var background: [String: Background] = [:]

  private struct Waiter<Answer> {
    let answer: (Answer) -> Void
    let deadline: DispatchWorkItem
  }

  private struct Background {
    let event: String
    let payload: [String: Any]
    let waiter: Waiter<GhostexFetchResult>
    /// Handed to the attached context; only that context can take one, so the end of its part fails all taken ones.
    var taken: Bool
  }

  init(
    foregroundSeconds: TimeInterval,
    backgroundSeconds: TimeInterval,
    schedule: @escaping (TimeInterval, DispatchWorkItem) -> Void
  ) {
    self.schedule = schedule
    self.foregroundSeconds = foregroundSeconds
    self.backgroundSeconds = backgroundSeconds
  }

  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }

  // MARK: Context

  /// A newer context (a reload) ends the part of the one attached so far.
  func attach(_ context: AnyObject) {
    let ended = locked { () -> Ended? in
      guard self.context !== context else { return nil }
      let ended = endAttachedPart()
      self.context = context
      return ended
    }
    if let ended { settle(ended) }
  }

  /// Ends `context`'s part; nothing happens when another context is attached by now.
  func detach(_ context: AnyObject) {
    let ended = locked { () -> Ended? in
      guard self.context === context else { return nil }
      self.context = nil
      return endAttachedPart()
    }
    if let ended { settle(ended) }
  }

  private typealias Ended = (answers: [Waiter<Bool>], failures: [Waiter<GhostexFetchResult>])

  /// Under the lock: removes what the attached context was asked and took; settled by the caller outside the lock.
  private func endAttachedPart() -> Ended {
    observed.removeAll()
    let answers = Array(foreground.values)
    foreground.removeAll()
    var failures: [Waiter<GhostexFetchResult>] = []
    for (id, entry) in background where entry.taken {
      failures.append(entry.waiter)
      background.removeValue(forKey: id)
    }
    return (answers, failures)
  }

  private func settle(_ ended: Ended) {
    for waiter in ended.answers { settle(waiter, false) }
    for waiter in ended.failures { settle(waiter, .failed) }
  }

  /// `context` listens to `event` from now on, or no longer. Returns what still waits for that listener, now the
  /// context's to hand over: Expo reports a listener on a queue of its own, after JavaScript took what waited, so
  /// something can come in between.
  @discardableResult
  func setObserved(_ event: String, _ on: Bool, by context: AnyObject) -> [[String: Any]] {
    locked {
      guard self.context === context else { return [] }
      guard on else {
        observed.remove(event)
        return []
      }
      observed.insert(event)
      let taps = pendingTaps.filter { $0.event == event }.map(\.tap)
      pendingTaps.removeAll { $0.event == event }
      let latest = pendingLatest.removeValue(forKey: event).map { [$0] } ?? []
      return taps + latest + takeBackground { $0.event == event }
    }
  }

  /// The attached context when `event` has a listener there.
  func listener(for event: String) -> AnyObject? {
    locked { observed.contains(event) ? context : nil }
  }

  /// The context to hand `payload` to now, or nil when it waits for a listener, in place of an earlier one.
  func latest(_ payload: [String: Any], event: String) -> AnyObject? {
    locked {
      if observed.contains(event), let context { return context }
      pendingLatest[event] = payload
      return nil
    }
  }

  // MARK: Taps

  /// The context to hand the tap to now, or nil when it is kept for the next context that takes the pending taps or
  /// listens.
  func tap(_ tap: [String: Any], event: String) -> AnyObject? {
    locked {
      if observed.contains(event), let context { return context }
      pendingTaps.append((event, tap))
      return nil
    }
  }

  /// The buffered taps, each once, for the attached context only: a replaced context still finishing its start
  /// cannot take the tap that launched the app away from the newer one.
  func takePendingTaps(by context: AnyObject) -> [[String: Any]] {
    locked {
      guard self.context === context else { return [] }
      defer { pendingTaps.removeAll() }
      return pendingTaps.map(\.tap)
    }
  }

  // MARK: In front

  /// Registers a question for the context listening to `event` and returns its id and that context; nil when no
  /// context listens (the caller answers at once). Unanswered in time, it is answered `false`.
  func askForeground(event: String, answer: @escaping (Bool) -> Void) -> (id: String, context: AnyObject)? {
    let id = UUID().uuidString
    let deadline = DispatchWorkItem { [weak self] in self?.settleForeground(id: id, taken: false) }
    let asked = locked { () -> AnyObject? in
      guard observed.contains(event), let context else { return nil }
      foreground[id] = Waiter(answer: answer, deadline: deadline)
      return context
    }
    guard let asked else { return nil }
    schedule(foregroundSeconds, deadline)
    return (id, asked)
  }

  /// The answer of `context`, which counts only while it is the attached one (all it was asked is its own then).
  /// Only the first answer for `id` counts.
  func answerForeground(id: String, taken: Bool, by context: AnyObject) {
    let waiter = locked { self.context === context ? foreground.removeValue(forKey: id) : nil }
    if let waiter { settle(waiter, taken) }
  }

  private func settleForeground(id: String, taken: Bool) {
    if let waiter = locked({ foreground.removeValue(forKey: id) }) { settle(waiter, taken) }
  }

  // MARK: Background

  /// Registers a background push and returns its payload with its `id` and the context listening to `event`, if any,
  /// which takes it now. Without an outcome in time, it fails.
  func backgroundPush(
    _ payload: [String: Any],
    event: String,
    complete: @escaping (GhostexFetchResult) -> Void
  ) -> (payload: [String: Any], context: AnyObject?) {
    let id = UUID().uuidString
    var withId = payload
    withId["id"] = id
    let deadline = DispatchWorkItem { [weak self] in self?.settleBackground(id: id, result: .failed) }
    let taker = locked { () -> AnyObject? in
      let taker = observed.contains(event) ? context : nil
      background[id] = Background(
        event: event,
        payload: withId,
        waiter: Waiter(answer: complete, deadline: deadline),
        taken: taker != nil
      )
      return taker
    }
    schedule(backgroundSeconds, deadline)
    return (withId, taker)
  }

  /// The background pushes no context took yet, now taken by `context` (when it is the attached one).
  func takePendingBackground(by context: AnyObject) -> [[String: Any]] {
    locked { self.context === context ? takeBackground { _ in true } : [] }
  }

  /// Under the lock: the background pushes of `matching` no context took yet, now taken by the attached one.
  private func takeBackground(_ matching: (Background) -> Bool) -> [[String: Any]] {
    var payloads: [[String: Any]] = []
    for (id, var entry) in background where !entry.taken && matching(entry) {
      entry.taken = true
      background[id] = entry
      payloads.append(entry.payload)
    }
    return payloads
  }

  /// The outcome reported by `context`, which counts only for a push it took while it is the attached one. Only the
  /// first outcome for `id` counts.
  func completeBackground(id: String, result: GhostexFetchResult, by context: AnyObject) {
    let entry = locked { () -> Background? in
      guard self.context === context, background[id]?.taken == true else { return nil }
      return background.removeValue(forKey: id)
    }
    if let entry { settle(entry.waiter, result) }
  }

  private func settleBackground(id: String, result: GhostexFetchResult) {
    if let entry = locked({ background.removeValue(forKey: id) }) { settle(entry.waiter, result) }
  }

  private func settle<Answer>(_ waiter: Waiter<Answer>, _ answer: Answer) {
    waiter.deadline.cancel()
    waiter.answer(answer)
  }
}
