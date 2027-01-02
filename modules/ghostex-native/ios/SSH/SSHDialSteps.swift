//
//  SSHDialSteps.swift
//  GhostexNative
//
//  What one `connect` did and how long each part took: `dialReport` (`DialReport` in GhostexNative.types.ts), which the
//  phone's timings read. Numbers and fixed words only, so it can go into a log as it is. Android's twin is
//  GhostexDialSteps.kt.
//

import Foundation

final class SSHDialSteps: @unchecked Sendable {
    enum Outcome: String {
        case ok, failed, cancelled, timeout

        init(_ error: Error) {
            switch error {
            case SSHError.cancelled: self = .cancelled
            case SSHError.timeout, SSHError.openTimedOut: self = .timeout
            default: self = .failed
            }
        }
    }

    final class Step {
        fileprivate let name: String
        fileprivate let startMs: Int
        fileprivate var ms: Int?
        fileprivate var outcome: Outcome?

        fileprivate init(name: String, startMs: Int) {
            self.name = name
            self.startMs = startMs
        }
    }

    private let lock = NSLock()
    private let startedAt = sshUptimeMs()
    private var steps: [Step] = []
    private var totalMs: Int?
    private var facts: [String: Any] = [:]

    func begin(_ name: String) -> Step {
        lock.lock()
        defer { lock.unlock() }
        let step = Step(name: name, startMs: sshUptimeMs() - startedAt)
        steps.append(step)
        return step
    }

    /// The first end counts: a step the dial's own end closed keeps that outcome.
    func end(_ step: Step, _ outcome: Outcome) {
        lock.lock()
        defer { lock.unlock() }
        endLocked(step, outcome)
    }

    private func endLocked(_ step: Step, _ outcome: Outcome) {
        guard step.outcome == nil else { return }
        step.ms = sshUptimeMs() - startedAt - step.startMs
        step.outcome = outcome
    }

    /// `tunnelReused`, `tunnelAddress`, `kex` or `cipher`.
    func note(_ fact: String, _ value: Any?) {
        lock.lock()
        defer { lock.unlock() }
        facts[fact] = value
    }

    /// Ends the dial; steps still running end with it.
    func finish(_ outcome: Outcome) {
        lock.lock()
        defer { lock.unlock() }
        guard totalMs == nil else { return }
        totalMs = sshUptimeMs() - startedAt
        // A forward opened together with the sign-in may still wait for its answer when the connect itself is done.
        if outcome != .ok { for step in steps { endLocked(step, outcome) } }
    }

    func report() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        var report = facts
        report["steps"] = steps.map { step -> [String: Any] in
            [
                "name": step.name,
                "startMs": step.startMs,
                "ms": step.ms.map { $0 as Any } ?? NSNull(),
                "outcome": step.outcome.map { $0.rawValue as Any } ?? NSNull(),
            ]
        }
        report["totalMs"] = totalMs.map { $0 as Any } ?? NSNull()
        return report
    }
}

/// Milliseconds on a clock that nobody sets.
func sshUptimeMs() -> Int {
    Int(DispatchTime.now().uptimeNanoseconds / 1_000_000)
}
