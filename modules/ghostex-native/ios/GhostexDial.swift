import ExpoModulesCore
import Foundation

/// One `connect` that still runs. Its promise settles once: with the dial's own end, or at once when it is called off.
final class GhostexDial: @unchecked Sendable {
    let connection: SSHConnection
    private let promise: Promise
    private let lock = NSLock()
    private var settled = false

    init(connection: SSHConnection, promise: Promise) {
        self.connection = connection
        self.promise = promise
    }

    /// True for the one caller that may settle the promise.
    func settle() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if settled { return false }
        settled = true
        return true
    }

    /// `disconnect`, or another connect under the same id: the dial ends in every step.
    func cancel() {
        connection.dialSteps.finish(.cancelled)
        if settle() { promise.reject(ghostexException(from: SSHError.cancelled)) }
        connection.cancelDial()
    }
}

/// The steps of the last connect under each id, for `dialReport`: a few computers and the dials beside them.
final class GhostexDialReports: @unchecked Sendable {
    private static let most = 32
    private let lock = NSLock()
    private var reports: [String: SSHDialSteps] = [:]
    /// Oldest first.
    private var order: [String] = []

    func keep(_ steps: SSHDialSteps, for id: String) {
        lock.lock()
        defer { lock.unlock() }
        order.removeAll { $0 == id }
        order.append(id)
        reports[id] = steps
        if order.count > Self.most { reports[order.removeFirst()] = nil }
    }

    func steps(for id: String) -> SSHDialSteps? {
        lock.lock()
        defer { lock.unlock() }
        return reports[id]
    }
}
