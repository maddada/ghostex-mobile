//
//  GhostexTerminalRegistry.swift
//  GhostexNative
//
//  Native registries backing the module contract:
//  - machineId  -> SSHConnection (multiplexed channels)
//  - sessionKey -> TerminalSessionEntry (ghostty view + PTY shell channel)
//
//  Terminal entries survive view unmount (warm sessions); JS enforces the
//  max-warm policy by calling closeTerminal.
//

import Foundation
import UIKit

// MARK: - Connection registry (thread-safe; connections are actors)

final class GhostexConnectionStore: @unchecked Sendable {
    static let shared = GhostexConnectionStore()

    private let lock = NSLock()
    private var connections: [String: SSHConnection] = [:]
    private var dials: [String: GhostexDial] = [:]
    /// Ids last dialled for another computer (`SshConfig.dialFor`): they send no connection states.
    private var sideDialIds: Set<String> = []
    private var hasDialled = false

    private init() {}

    /// Whether this process ever dialled or opened a tunnel. It stays true, so a connection, tunnel or terminal that
    /// outlived a restart of the script is never missed.
    var everDialled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return hasDialled
    }

    func noteDialled() {
        lock.lock()
        defer { lock.unlock() }
        hasDialled = true
    }

    /// Registers a dial; returns the one under the same id it replaces, for the caller to call off.
    func begin(_ dial: GhostexDial, for id: String, isSideDial: Bool) -> GhostexDial? {
        lock.lock()
        defer { lock.unlock() }
        hasDialled = true
        if isSideDial { sideDialIds.insert(id) } else { sideDialIds.remove(id) }
        let previous = dials[id]
        dials[id] = dial
        return previous
    }

    func isSideDial(_ id: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return sideDialIds.contains(id)
    }

    /// Takes the running dial away, for the caller to call off.
    func takeDial(for id: String) -> GhostexDial? {
        lock.lock()
        defer { lock.unlock() }
        return dials.removeValue(forKey: id)
    }

    /// The dial failed. False when it was called off or replaced meanwhile.
    func drop(_ dial: GhostexDial, for id: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard dials[id] === dial else { return false }
        dials[id] = nil
        return true
    }

    /// The dial's connection is up and in use now. Not when it was called off or replaced meanwhile.
    func finish(_ dial: GhostexDial, for id: String) -> (finished: Bool, previous: SSHConnection?) {
        lock.lock()
        defer { lock.unlock() }
        guard dials[id] === dial else { return (false, nil) }
        dials[id] = nil
        let previous = connections[id]
        connections[id] = dial.connection
        return (true, previous)
    }

    /// Puts `next` in use as `id`'s connection, unless `dialId` has another one by now. The one before is found under
    /// `keptId` from then on, when there is one; `displaced` is what that id still had.
    func switchOver(
        _ next: SSHConnection, from dialId: String, to id: String, keepingAs keptId: String?
    ) -> (switched: Bool, previous: SSHConnection?, displaced: SSHConnection?) {
        lock.lock()
        defer { lock.unlock() }
        guard connections[dialId] === next else { return (false, nil, nil) }
        connections[dialId] = nil
        let previous = connections[id]
        connections[id] = next
        guard let keptId, let previous else { return (true, previous, nil) }
        // It may have been a dial's id, whose connection states nobody hears.
        sideDialIds.remove(keptId)
        return (true, previous, connections.updateValue(previous, forKey: keptId))
    }

    /// The id a connection is in use under, or nil once it was replaced or closed.
    func id(of connection: SSHConnection) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return connections.first { $0.value === connection }?.key
    }

    func all() -> [SSHConnection] {
        lock.lock()
        defer { lock.unlock() }
        return Array(connections.values)
    }

    func connection(for machineId: String) -> SSHConnection? {
        lock.lock()
        defer { lock.unlock() }
        return connections[machineId]
    }

    /// Replaces any existing connection and returns the previous one (caller disconnects it).
    @discardableResult
    func set(_ connection: SSHConnection?, for machineId: String) -> SSHConnection? {
        lock.lock()
        defer { lock.unlock() }
        let previous = connections[machineId]
        if let connection {
            connections[machineId] = connection
        } else {
            connections.removeValue(forKey: machineId)
        }
        return previous
    }
}

// MARK: - Terminal session entry

/// One native terminal: ghostty surface/view + SSH PTY shell channel.
@MainActor
final class TerminalSessionEntry {
    let sessionKey: String
    let machineId: String
    let connection: SSHConnection

    /// True for `ghostex attach` (zmx-backed) sessions; gates the explicit
    /// native viewport refresh.
    let zmxBacked: Bool

    var view: GhosttyTerminalView?
    var shellId: UUID?
    /// Grid pinned by setTerminalGrid; nil while the view sizes the surface itself.
    var explicitGrid: (cols: Int, rows: Int)?
    var fontSize: Double
    var pumpTask: Task<Void, Never>?
    weak var hostView: GhostexTerminalHostView?

    /// Set when the entry was closed intentionally (suppresses the extra
    /// "closed" event when the byte pump drains).
    var isClosed = false

    /// Set when the module's `disconnect` took the entry down with its machine's connection,
    /// as opposed to a close or a newer open of its key: an open still starting on it then
    /// fails, because its tab is still waiting for it.
    var removedByDisconnect = false

    init(
        sessionKey: String,
        machineId: String,
        connection: SSHConnection,
        fontSize: Double,
        zmxBacked: Bool = false
    ) {
        self.sessionKey = sessionKey
        self.machineId = machineId
        self.connection = connection
        self.fontSize = fontSize
        self.zmxBacked = zmxBacked
    }

    func teardown() {
        isClosed = true
        pumpTask?.cancel()
        pumpTask = nil

        if let shellId {
            let connection = self.connection
            Task {
                await connection.closeShell(shellId)
            }
        }
        shellId = nil

        hostView?.detachTerminalView()
        hostView = nil

        view?.cleanup()
        view?.removeFromSuperview()
        view = nil
    }
}

// MARK: - Terminal registry (main-actor: owns UIKit-backed entries)

@MainActor
final class GhostexTerminalRegistry {
    static let shared = GhostexTerminalRegistry()

    private(set) var entries: [String: TerminalSessionEntry] = [:]
    /// Mounted host views by session key, for the whole mounted life of the view —
    /// not just while it waits for a first entry. A reconnect replaces the entry
    /// under a key that a host is already showing, and that host has to be moved
    /// onto the replacement instead of keeping the dead terminal on screen.
    private var mountedHosts: [String: WeakHostView] = [:]
    private var ghosttyApp: Ghostty.App?

    private init() {}

    private struct WeakHostView {
        weak var value: GhostexTerminalHostView?
    }

    /// Shared libghostty app instance (created lazily on first terminal).
    func sharedGhosttyApp() -> Ghostty.App {
        if let ghosttyApp {
            return ghosttyApp
        }
        let app = Ghostty.App()
        ghosttyApp = app
        return app
    }

    /// After a module-global settings change: drop the configs built for the previous settings
    /// (no-op before the first terminal created the app).
    func discardCachedSurfaceConfigs() {
        ghosttyApp?.discardCachedSurfaceConfigs()
    }

    func entry(for sessionKey: String) -> TerminalSessionEntry? {
        entries[sessionKey]
    }

    func register(_ entry: TerminalSessionEntry) {
        entries[entry.sessionKey] = entry
        mountedHosts[entry.sessionKey]?.value?.attachIfNeeded()
    }

    /// Called when a host view takes a session key; it stays tracked until it releases it.
    func trackHost(_ host: GhostexTerminalHostView, for sessionKey: String) {
        mountedHosts[sessionKey] = WeakHostView(value: host)
        host.attachIfNeeded()
    }

    /// Called when a host view unmounts or switches to another session key.
    func untrackHost(_ host: GhostexTerminalHostView, for sessionKey: String) {
        guard let tracked = mountedHosts[sessionKey]?.value else {
            mountedHosts.removeValue(forKey: sessionKey)
            return
        }
        if tracked === host { mountedHosts.removeValue(forKey: sessionKey) }
    }

    func remove(_ sessionKey: String) -> TerminalSessionEntry? {
        entries.removeValue(forKey: sessionKey)
    }

    /// Removes `entry` only while it is the one registered under its key, so an open that
    /// lost its key to a newer open cannot take that one with it. True when it was removed.
    @discardableResult
    func remove(_ entry: TerminalSessionEntry) -> Bool {
        guard entries[entry.sessionKey] === entry else { return false }
        entries.removeValue(forKey: entry.sessionKey)
        return true
    }

    func sessionKeys() -> [String] {
        Array(entries.keys)
    }

    func entries(where belongs: (TerminalSessionEntry) -> Bool) -> [TerminalSessionEntry] {
        entries.values.filter(belongs)
    }
}
