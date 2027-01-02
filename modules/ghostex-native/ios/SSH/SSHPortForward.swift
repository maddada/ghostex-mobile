//
//  SSHPortForward.swift
//  GhostexNative
//
//  SSH local port forwarding (direct-tcpip) on top of the machine's existing,
//  already-authenticated libssh2 session: a loopback listener on the phone whose
//  every accepted connection gets its own channel to `<remoteHost>:<remotePort>` on
//  the remote. Nothing is configured on the PC.
//
//  All libssh2 calls stay on the SSHConnection actor, and the channels are
//  serviced by the same `ioLoop` that already drives shell and exec channels, so
//  the session handle is never touched from two threads. Only Network.framework
//  callbacks run off-actor, and they hop straight back in.
//

import Foundation
import Network
import os.log
import libssh2

// MARK: - Forward state

/// One accepted loopback connection bridged onto its own direct-tcpip channel.
/// Only ever touched on the SSHConnection actor.
final class PortForwardChannel {
    let id: UUID
    let remotePort: Int
    let channel: OpaquePointer
    let connection: NWConnection
    /// The listener it came in through.
    weak var forward: PortForwardListener?

    /// Bytes read from the phone-side socket that libssh2 has not accepted yet.
    var pendingToRemote = Data()
    /// True while an NWConnection send is in flight (back-pressure, remote -> local).
    var sendInFlight = false
    /// True while an NWConnection receive is armed (back-pressure, local -> remote).
    var receiveArmed = false
    /// The phone-side socket reached EOF; the channel still has to be told.
    var localEOF = false
    var sentEOF = false

    init(id: UUID, remotePort: Int, channel: OpaquePointer, connection: NWConnection) {
        self.id = id
        self.remotePort = remotePort
        self.channel = channel
        self.connection = connection
    }
}

/// A channel to a forward's target, and the session it belongs to: a pointer of a freed session is never used.
struct SSHOpenedChannel: @unchecked Sendable {
    let channel: OpaquePointer
    let generation: Int
}

/// A channel asked for while the sign-in was still unanswered. `opener` holds the channel-open claim until it settles.
struct SSHEarlyOpen: @unchecked Sendable {
    let target: SSHForwardTarget
    let opener: UUID
    /// There already; otherwise the next libssh2 call for the same target goes on with it.
    let channel: OpaquePointer?
}

/// A channel that is open already, or on its way.
typealias SSHChannelOpening = Task<SSHOpenedChannel, Error>

/// One live forward: the loopback listener plus the channels it has spawned. Only its owner's actor touches it, except
/// `owner` itself, which changes when another connection takes the forward over.
final class PortForwardListener: @unchecked Sendable {
    let remotePort: Int
    /// direct-tcpip target host, resolved on the remote machine.
    let remoteHost: String
    /// Set once the listener is ready, before anyone learns of it.
    var localPort = 0
    let listener: NWListener
    var channelIds: Set<UUID> = []
    /// Channels to the target asked for ahead; the first accepted connections get them, in this order.
    var readyChannels: [SSHChannelOpening] = []

    private let lock = NSLock()
    private weak var currentOwner: SSHConnection?

    /// The connection it dials through.
    var owner: SSHConnection? {
        get {
            lock.lock()
            defer { lock.unlock() }
            return currentOwner
        }
        set {
            lock.lock()
            defer { lock.unlock() }
            currentOwner = newValue
        }
    }

    /// Every listener and connection callback runs here; the actor owns the state.
    static let queue = DispatchQueue(label: "app.ghostex.mobile.portforward", qos: .userInitiated)

    init(remotePort: Int, remoteHost: String, listener: NWListener, owner: SSHConnection) {
        self.remotePort = remotePort
        self.remoteHost = remoteHost
        self.listener = listener
        self.currentOwner = owner
    }

    func close() {
        listener.stateUpdateHandler = nil
        listener.cancel()
    }
}

/// One live forward as reported to JS.
struct PortForwardInfo: Sendable {
    let remotePort: Int
    let localPort: Int
}

/// A channel whose non-blocking close is still in progress. Only ever touched on the SSHConnection actor.
final class ClosingChannel {
    let channel: OpaquePointer
    /// An exec channel: it keeps one of the native command slots until its close completes.
    let holdsCommandSlot: Bool
    /// The finished command whose result waits for the computer's CLOSE (`SSHConnection.completeClosedExec`).
    let execRequestId: UUID?
    /// When our CLOSE went out (the send queue takes it at once); the computer's CLOSE is awaited from then.
    var closeSentAt: Date?
    /// `libssh2_channel_close` returned: our EOF and CLOSE are out (not proof of the computer's CLOSE).
    var closeReturned = false
    /// The close failed (the transport went): the computer's CLOSE will never be seen.
    var closeFailed = false
    /// The computer's CLOSE arrived, or the close failed: the channel can be freed.
    var closed = false

    init(channel: OpaquePointer, holdsCommandSlot: Bool, execRequestId: UUID?) {
        self.channel = channel
        self.holdsCommandSlot = holdsCommandSlot
        self.execRequestId = execRequestId
    }
}

/// Hands one accepted connection from the listener queue to the actor. NWConnection is
/// safe to use from any thread (its own callbacks are queue-scheduled), it is just not
/// marked Sendable.
final class PortForwardConnectionBox: @unchecked Sendable {
    let connection: NWConnection

    init(_ connection: NWConnection) {
        self.connection = connection
    }
}

/// One-shot gate so a listener's repeated state updates resume the continuation once.
private final class ListenerReadyGate: @unchecked Sendable {
    private let lock = NSLock()
    private var settled = false

    func settle() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if settled { return false }
        settled = true
        return true
    }
}

// MARK: - SSHConnection port forwarding

extension SSHConnection {
    /// direct-tcpip target host when the caller names none, resolved on the remote machine.
    static let defaultForwardRemoteHost = "localhost"
    /// The forward is reachable from this device only; the SSH channel carries the traffic.
    private static var forwardLoopbackHost: String { "127.0.0.1" }
    private static var forwardBufferBytes: Int { 32768 }
    private static var minTCPPort: Int { 1 }
    private static var maxTCPPort: Int { 65535 }
    /**
     * How long one direct-tcpip open may take, including the wait for the
     * session's channel-open claim. The claim serialises every opener, so an
     * open that never finished would keep shells and exec channels from ever
     * starting.
     */
    private static var directChannelOpenTimeout: TimeInterval {
        #if GHOSTEX_SSH_HARNESS
        if harnessDirectOpenTimeout > 0 { return harnessDirectOpenTimeout }
        #endif
        return 15
    }
    /// How long a forward's open channel waits for the first connection: a server drops one that never says anything.
    private static var readyChannelNanoseconds: UInt64 { 5_000_000_000 }
    /// How long a channel opened with the sign-in waits for its `startPortForward`.
    private static var earlyChannelNanoseconds: UInt64 { 10_000_000_000 }
    /// Channels one `openForwards` entry may ask for, whatever the number says.
    private static var maxEarlyChannels: Int { 4 }
    /// A loopback listener that has not reached `.ready` by then never will.
    private static var listenerReadyTimeoutNanoseconds: UInt64 { 10_000_000_000 }

    /**
     * Start (or reuse) the loopback forward for `remoteHost:remotePort` on the machine and
     * return the port it listens on here. One channel is opened first, so a port nothing is
     * bound to, and an sshd that refuses forwarding, fail here instead of leaving the app
     * with a listener that can never carry a byte; it then carries the forward's first
     * connection. A live forward for the same port that dials another host is replaced.
     *
     * The host is the caller's for the reason in the Android module's `startPortForward`
     * (GhostexSshConnection.kt): gxserver binds `127.0.0.1` only, and Windows OpenSSH resolves
     * `localhost` to `::1` without falling back, so the chat names `127.0.0.1` while Web Preview
     * keeps `localhost`.
     */
    func startPortForward(remotePort: Int, remoteHost: String) async throws -> Int {
        guard remotePort >= Self.minTCPPort, remotePort <= Self.maxTCPPort else {
            throw SSHError.portOutOfRange(remotePort)
        }
        guard isConnected, !isHandingOver else { throw SSHError.notConnected }
        if let existing = portForwards[remotePort] {
            if existing.remoteHost == remoteHost {
                return existing.localPort
            }
            stopPortForward(remotePort: remotePort)
        }

        logger.info(
            "startPortForward \(self.config.machineId, privacy: .public) remote=\(remoteHost, privacy: .public):\(remotePort)"
        )

        /*
         * Both steps below suspend, and a stop or a disconnect can land in
         * either gap. Publishing the listener afterwards would rebind a forward
         * the caller already asked to be gone, and nothing would ever close it —
         * so every resumption re-checks the session and this token.
         */
        let generation = portForwardTeardownGeneration

        var ahead = earlyChannels.removeValue(forKey: SSHForwardTarget(host: remoteHost, port: remotePort)) ?? []
        let opening = ahead.isEmpty ? nil : ahead.removeFirst()
        // Whatever ends this start before the listener has them.
        defer { for further in ahead { discardOnceOpen(further) } }
        let first = try await firstChannel(opening, remoteHost: remoteHost, remotePort: remotePort)

        guard isConnected, !isHandingOver, portForwardTeardownGeneration == generation else {
            discard(first)
            throw SSHError.notConnected
        }
        // A concurrent start for the same port may have finished while the channel opened.
        if let existing = portForwards[remotePort], existing.remoteHost == remoteHost {
            discard(first)
            return existing.localPort
        }

        let forward: PortForwardListener
        do {
            forward = try await makeLoopbackListener(remotePort: remotePort, remoteHost: remoteHost)
        } catch {
            discard(first)
            throw error
        }
        if let existing = portForwards[remotePort], existing.remoteHost == remoteHost {
            forward.close()
            discard(first)
            return existing.localPort
        }
        guard isConnected, !isHandingOver, portForwardTeardownGeneration == generation else {
            forward.close()
            discard(first)
            throw SSHError.notConnected
        }
        keepReady([SSHChannelOpening { first }] + ahead, for: forward)
        ahead = []
        // A concurrent start that dials another host finished first; the later one replaces it.
        if portForwards[remotePort] != nil {
            stopPortForward(remotePort: remotePort)
        }
        portForwards[remotePort] = forward
        watchForwardListener(forward)
        logger.info(
            "portForward \(self.config.machineId, privacy: .public):\(remotePort) listening on 127.0.0.1:\(forward.localPort)"
        )
        return forward.localPort
    }

    /// Close the forward for `remotePort`, including its in-flight channels. No-op when absent.
    func stopPortForward(remotePort: Int) {
        let further = furtherForwards.filter { $0.remotePort == remotePort }
        furtherForwards.removeAll { $0.remotePort == remotePort }
        let forwards = [portForwards.removeValue(forKey: remotePort)].compactMap { $0 } + further
        guard !forwards.isEmpty else { return }
        portForwardTeardownGeneration += 1
        logger.info(
            "stopPortForward \(self.config.machineId, privacy: .public) remotePort=\(remotePort)"
        )
        for forward in forwards {
            forward.close()
            endConnections(of: forward)
        }
    }

    /// Live forwards, lowest remote port first.
    func listPortForwards() -> [PortForwardInfo] {
        portForwards.values
            .map { PortForwardInfo(remotePort: $0.remotePort, localPort: $0.localPort) }
            .sorted { $0.remotePort < $1.remotePort }
    }

    /// Tear every forward down. Called whenever the session behind them goes away. While another connection takes
    /// over, the listeners stay open for it (`releaseForwards`) and only what runs through them ends.
    func closeAllPortForwards() {
        endForwards()
        for id in Array(forwardChannels.keys) {
            closeForwardChannel(id)
        }
    }

    private func endForwards(keepingConnections: Bool = false) {
        // A listener the last switch left beside the port's own is only worth keeping while something uses it.
        let unused = furtherForwards.filter { $0.channelIds.isEmpty }
        let used = Array(portForwards.values) + furtherForwards.filter { !$0.channelIds.isEmpty }
        portForwards.removeAll()
        furtherForwards.removeAll()
        portForwardTeardownGeneration += 1
        for forward in unused { forward.close() }
        if isHandingOver {
            parkedForwards += used
        } else {
            for forward in used { forward.close() }
        }
        if keepingConnections {
            for state in forwardChannels.values { state.forward = nil }
            for forward in used { forward.channelIds.removeAll() }
        }
        for forward in unused + used { endConnections(of: forward) }
    }

    private func endConnections(of forward: PortForwardListener) {
        let ready = forward.readyChannels
        forward.readyChannels = []
        for opening in ready { discardOnceOpen(opening) }
        for id in Array(forward.channelIds) {
            closeForwardChannel(id)
        }
        forward.channelIds.removeAll()
    }

    // MARK: Taking over

    /// The forwards of a connection that is being replaced (after `beginHandover`), without what ran through them: that
    /// ends, or stays with this connection when it `goesOn`.
    func releaseForwards(goesOn: Bool) -> [PortForwardListener] {
        if goesOn { endForwards(keepingConnections: true) } else { closeAllPortForwards() }
        defer { parkedForwards.removeAll() }
        return parkedForwards
    }

    /**
     * Goes on with the forwards of the connection this one replaces, with their phone ports, so a page or socket
     * address made from one stays right; connections through them reconnect to it.
     */
    func takeOver(_ forwards: [PortForwardListener]) {
        guard isConnected else {
            for forward in forwards { forward.close() }
            return
        }
        for forward in forwards {
            forward.owner = self
            watchForwardListener(forward)
            let own = portForwards[forward.remotePort]
            // The previous connection's main ones come first and stay the ones given out: a page keeps its address however
            // often this happens.
            if let own, own.remoteHost != forward.remoteHost || forwards.contains(where: { $0 === own }) {
                furtherForwards.append(forward)
                continue
            }
            // This connection's own listener for the port may carry a connection already, opened before the switch.
            if let own { furtherForwards.append(own) }
            portForwards[forward.remotePort] = forward
        }
    }

    private func carries(_ forward: PortForwardListener) -> Bool {
        portForwards[forward.remotePort] === forward || furtherForwards.contains { $0 === forward }
    }

    /// Whether a connection accepted by `forward` is this one's to serve. One that goes on beside its successor
    /// finishes what it had accepted by the time that one took the forward.
    private func serves(_ forward: PortForwardListener) -> Bool {
        isConnected && (carries(forward) || isHandingOver)
    }

    // MARK: Channels opened ahead

    /// The forward whose first channel is asked for together with the sign-in.
    var firstEarlyTarget: SSHForwardTarget? {
        config.openForwards.first { Self.isTCPPort($0.target.port) }?.target
    }

    private static func isTCPPort(_ port: Int) -> Bool { port >= minTCPPort && port <= maxTCPPort }

    /**
     * Signs in with `step`, a libssh2 sign-in with a key, and asks for the first channel to `target` right behind the
     * signed request.
     *
     * CDXC:RemoteMachines 2026-12-31 WHY:
     * The channel used to be asked for after the sign-in's answer, a round trip of its own. A server reads what comes
     * behind the signature once the sign-in is through, and answers both together (measured against OpenSSH 10.6 at
     * 300 ms: 7.1 round trips up to the first answer instead of 8.1). libssh2 first asks whether the key would do and
     * signs only after a yes, so the request leaves behind the second packet: a key the computer does not know never
     * gets that far.
     * SEE-ALSO: GhostexSshSignIn.kt, which does the same on Android.
     */
    func signIn(_ session: OpaquePointer, askingFor target: SSHForwardTarget?, step: () -> Int32) -> Int32 {
        guard let target else { return step() }
        let sentBefore = sendQueue.acceptedPackets
        let deadline = Date().addingTimeInterval(config.connectionTimeout)
        var asked = false
        // Only libssh2 stops waiting here. The send queue still drains itself: the I/O loop does not run yet.
        libssh2_session_set_blocking(session, 0)
        defer { libssh2_session_set_blocking(session, 1) }
        while true {
            let result = step()
            guard result == LIBSSH2_ERROR_EAGAIN else { return result }
            if !asked, sendQueue.acceptedPackets - sentBefore >= 2 {
                asked = true
                askEarly(session, for: target)
                // It may have read the sign-in's answer from the socket already.
                continue
            }
            if Date() >= deadline { return LIBSSH2_ERROR_TIMEOUT }
            var pfd = pollfd(fd: socket, events: Int16(POLLIN), revents: 0)
            _ = poll(&pfd, 1, 250)
        }
    }

    private func askEarly(_ session: OpaquePointer, for target: SSHForwardTarget) {
        let opener = UUID()
        guard claimChannelOpen(opener) else { return }
        let channel = libssh2_channel_direct_tcpip_ex(
            session, target.host, Int32(target.port), Self.forwardLoopbackHost, 0
        )
        if channel != nil || libssh2_session_last_errno(session) == LIBSSH2_ERROR_EAGAIN {
            earlyOpen = SSHEarlyOpen(target: target, opener: opener, channel: channel)
        } else {
            releaseChannelOpen(opener)
        }
    }

    /// Asks for the channels of `openForwards` as soon as the sign-in is through, without the app having to ask.
    func openEarlyChannels() {
        let begun = earlyOpen
        earlyOpen = nil
        for forward in config.openForwards {
            let target = forward.target
            guard Self.isTCPPort(target.port), earlyChannels[target] == nil else { continue }
            // libssh2 opens one channel at a time, so each further one is a round trip behind the one before it.
            let openings = (0..<min(max(forward.channels, 1), Self.maxEarlyChannels)).map { index in
                openAhead(
                    target,
                    step: index == 0 ? dialSteps.begin("forward.open") : nil,
                    begun: index == 0 && begun?.target == target ? begun : nil
                )
            }
            earlyChannels[target] = openings
            Task {
                try? await Task.sleep(nanoseconds: Self.earlyChannelNanoseconds)
                // Nobody asked for the forward after all.
                guard self.earlyChannels[target] == openings else { return }
                self.earlyChannels[target] = nil
                for opening in openings { self.discardOnceOpen(opening) }
            }
        }
    }

    private func openAhead(
        _ target: SSHForwardTarget, step: SSHDialSteps.Step?, begun: SSHEarlyOpen?
    ) -> SSHChannelOpening {
        let steps = dialSteps
        return Task { () throws -> SSHOpenedChannel in
            do {
                let channel = try await self.openDirectChannel(
                    remoteHost: target.host, remotePort: target.port, begun: begun
                )
                if let step { steps.end(step, .ok) }
                return SSHOpenedChannel(channel: channel, generation: self.sessionGeneration)
            } catch {
                if let step { steps.end(step, .init(error)) }
                throw error
            }
        }
    }

    /// The channel a new forward starts with: the one opened with the sign-in when there is one.
    private func firstChannel(
        _ opening: SSHChannelOpening?, remoteHost: String, remotePort: Int
    ) async throws -> SSHOpenedChannel {
        if let opening {
            let opened = try await opening.value
            if isUsable(opened) { return opened }
            discard(opened)
        }
        let channel = try await openDirectChannel(remoteHost: remoteHost, remotePort: remotePort)
        return SSHOpenedChannel(channel: channel, generation: sessionGeneration)
    }

    private func isUsable(_ opened: SSHOpenedChannel) -> Bool {
        opened.generation == sessionGeneration && libssh2Session != nil && libssh2_channel_eof(opened.channel) == 0
    }

    private func discard(_ opened: SSHOpenedChannel) {
        guard opened.generation == sessionGeneration, libssh2Session != nil else { return }
        retireChannel(opened.channel)
    }

    /// Closes a channel asked for ahead that nobody needs, once it is there.
    private func discardOnceOpen(_ opening: SSHChannelOpening) {
        Task {
            if let opened = try? await opening.value { self.discard(opened) }
        }
    }

    private func keepReady(_ openings: [SSHChannelOpening], for forward: PortForwardListener) {
        forward.readyChannels = openings
        Task { [weak forward] in
            try? await Task.sleep(nanoseconds: Self.readyChannelNanoseconds)
            guard let forward, self.carries(forward) else { return }
            let unused = forward.readyChannels
            forward.readyChannels = []
            for opening in unused { self.discardOnceOpen(opening) }
        }
    }

    /// The next channel asked for ahead that opened and still lives.
    private func nextReadyChannel(of forward: PortForwardListener) async -> OpaquePointer? {
        while !forward.readyChannels.isEmpty {
            let opening = forward.readyChannels.removeFirst()
            guard let opened = try? await opening.value else { continue }
            if isUsable(opened) { return opened.channel }
            discard(opened)
        }
        return nil
    }

    // MARK: Listener

    private func makeLoopbackListener(remotePort: Int, remoteHost: String) async throws -> PortForwardListener {
        let parameters = NWParameters.tcp
        // Loopback only: the phone must never republish the remote's app to its network.
        parameters.requiredLocalEndpoint = NWEndpoint.hostPort(
            host: NWEndpoint.Host(Self.forwardLoopbackHost),
            port: .any
        )
        if let tcp = parameters.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options {
            tcp.noDelay = true
        }

        let listener: NWListener
        do {
            listener = try NWListener(using: parameters)
        } catch {
            throw SSHError.socketError(
                "Could not bind a loopback listener: \(error.localizedDescription)"
            )
        }

        let forward = PortForwardListener(
            remotePort: remotePort, remoteHost: remoteHost, listener: listener, owner: self
        )
        listener.newConnectionHandler = { [weak forward] connection in
            guard let forward, let owner = forward.owner else {
                connection.cancel()
                return
            }
            let box = PortForwardConnectionBox(connection)
            Task { await owner.acceptForwardConnection(box, through: forward) }
        }

        do {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                let gate = ListenerReadyGate()
                /*
                 * `.waiting` is not a terminal state: Network.framework keeps
                 * retrying a listener it cannot bind and reports nothing else,
                 * which would leave this continuation suspended for good.
                 */
                let readyTimeout = Task {
                    try? await Task.sleep(nanoseconds: Self.listenerReadyTimeoutNanoseconds)
                    if gate.settle() { continuation.resume(throwing: SSHError.timeout) }
                }
                listener.stateUpdateHandler = { state in
                    switch state {
                    case .ready:
                        if gate.settle() {
                            readyTimeout.cancel()
                            continuation.resume()
                        }
                    case .failed(let error):
                        if gate.settle() {
                            readyTimeout.cancel()
                            continuation.resume(
                                throwing: SSHError.socketError(
                                    "Loopback listener failed: \(error.localizedDescription)"
                                )
                            )
                        }
                    case .cancelled:
                        if gate.settle() {
                            readyTimeout.cancel()
                            continuation.resume(
                                throwing: SSHError.socketError("Loopback listener was cancelled")
                            )
                        }
                    default:
                        break
                    }
                }
                listener.start(queue: PortForwardListener.queue)
            }
        } catch {
            listener.cancel()
            throw error
        }

        guard let port = listener.port?.rawValue, port > 0 else {
            listener.cancel()
            throw SSHError.socketError("Loopback listener did not report a port")
        }
        forward.localPort = Int(port)
        return forward
    }

    /**
     * Keep watching a listener that has already reached `.ready`. It can still
     * fail — the OS reclaims the port while the app is suspended, for one — and
     * a forward whose listener is dead accepts nothing, so it is retired rather
     * than left in the table for `listPortForwards` to report.
     */
    private func watchForwardListener(_ forward: PortForwardListener) {
        forward.listener.stateUpdateHandler = { [weak forward] state in
            switch state {
            case .failed, .cancelled:
                guard let forward, let owner = forward.owner else { return }
                Task { await owner.noteForwardListenerDied(forward) }
            default:
                break
            }
        }
    }

    private func noteForwardListenerDied(_ forward: PortForwardListener) {
        guard carries(forward) else { return }
        logger.warning(
            "portForward \(self.config.machineId, privacy: .public):\(forward.remotePort) listener stopped; dropping the forward"
        )
        if portForwards[forward.remotePort] === forward { portForwards[forward.remotePort] = nil }
        furtherForwards.removeAll { $0 === forward }
        portForwardTeardownGeneration += 1
        forward.close()
        endConnections(of: forward)
    }

    /// Give one accepted socket its own channel. Every failure here closes that socket only.
    private func acceptForwardConnection(_ box: PortForwardConnectionBox, through forward: PortForwardListener) async {
        let connection = box.connection
        let remotePort = forward.remotePort
        guard serves(forward) else {
            connection.cancel()
            return
        }
        connection.start(queue: PortForwardListener.queue)

        let channel: OpaquePointer
        do {
            if let ready = await nextReadyChannel(of: forward) {
                channel = ready
            } else {
                channel = try await openDirectChannel(remoteHost: forward.remoteHost, remotePort: remotePort)
            }
        } catch {
            let detail = (error as? LocalizedError)?.errorDescription ?? String(describing: error)
            logger.warning(
                "portForward \(self.config.machineId, privacy: .public):\(remotePort) dial failed: \(detail, privacy: .public)"
            )
            connection.cancel()
            return
        }

        // The forward may have been stopped, or the connection replaced, while it opened.
        guard serves(forward) else {
            connection.cancel()
            retireChannel(channel)
            return
        }

        let id = UUID()
        let state = PortForwardChannel(
            id: id,
            remotePort: remotePort,
            channel: channel,
            connection: connection
        )
        forwardChannels[id] = state
        // Another connection's by now, when it was taken over meanwhile.
        if carries(forward) {
            state.forward = forward
            forward.channelIds.insert(id)
        }
        startIOLoop()
        armForwardReceive(id)
    }

    // MARK: Channel open

    /**
     * Open one direct-tcpip channel to the remote's `remoteHost:remotePort`. Non-blocking so
     * the shell and exec channels keep flowing while the remote answers; the channel-open
     * claim is what keeps this from clobbering another opener's session state.
     */
    private func openDirectChannel(
        remoteHost: String, remotePort: Int, begun: SSHEarlyOpen? = nil
    ) async throws -> OpaquePointer {
        /*
         * Bounded on both halves: waiting for the claim, and holding it across
         * the EAGAIN retries below. An open still in flight when the bound passes
         * keeps the claim until libssh2's own read timeout settles it
         * (SSHChannelOpens.swift), never longer.
         */
        let generation = sessionGeneration
        if let begun, let channel = begun.channel {
            releaseChannelOpen(begun.opener)
            return channel
        }
        let opener: UUID
        if let begun {
            opener = begun.opener
        } else {
            opener = try await awaitChannelOpenClaim(timeout: Self.directChannelOpenTimeout)
        }
        let deadline = Date().addingTimeInterval(Self.directChannelOpenTimeout)
        let target = Self.forwardLoopbackHost
        let open: (OpaquePointer) -> OpaquePointer? = { session in
            libssh2_channel_direct_tcpip_ex(session, remoteHost, Int32(remotePort), target, 0)
        }
        var started = begun != nil
        do {
            while true {
                try Task.checkCancellation()
                let session = try liveSession(since: generation)
                if let channel = open(session) {
                    releaseChannelOpen(opener)
                    return channel
                }
                let lastError = libssh2_session_last_errno(session)
                if lastError == LIBSSH2_ERROR_EAGAIN {
                    started = true
                    if Date() >= deadline { throw SSHError.timeout }
                    await waitForSocket()
                    continue
                }
                releaseChannelOpen(opener)
                if lastError == LIBSSH2_ERROR_TIMEOUT {
                    throw SSHError.openTimedOut(Self.lastErrorText(session))
                }
                throw Self.directChannelError(
                    session: session,
                    lastError: lastError,
                    remotePort: remotePort
                )
            }
        } catch {
            // Timed out or cancelled with libssh2's open in flight: finished without a forward, never left for the
            // next opener to adopt (SSHChannelOpens.swift).
            let inFlight = started && channelOpenClaim == opener && sessionGeneration == generation
                && libssh2Session != nil && !transportDeadOrFailing
            if inFlight {
                abandonOpen(AbandonedChannelOpen(owner: opener, holdsCommandSlot: false, what: "a forward", resume: open))
            } else if channelOpenClaim == opener {
                releaseChannelOpen(opener)
            }
            throw error
        }
    }

    /// libssh2 1.11 renders the SSH_MSG_CHANNEL_OPEN_FAILURE reason code into the session's
    /// last error message, which is the only place the honest cause is available.
    private static func directChannelError(
        session: OpaquePointer,
        lastError: Int32,
        remotePort: Int
    ) -> SSHError {
        var messagePointer: UnsafeMutablePointer<CChar>?
        var messageLength: Int32 = 0
        libssh2_session_last_error(session, &messagePointer, &messageLength, 0)
        let message = messagePointer.map { String(cString: $0) } ?? ""

        if message.contains("administratively prohibited") {
            return .portForwardingProhibited
        }
        if message.contains("connect failed") {
            return .portForwardNotListening(remotePort)
        }
        if lastError == LIBSSH2_ERROR_SOCKET_SEND
            || lastError == LIBSSH2_ERROR_SOCKET_RECV
            || lastError == LIBSSH2_ERROR_SOCKET_DISCONNECT {
            return .socketError(
                message.isEmpty ? "direct-tcpip open failed: \(lastError)" : message
            )
        }
        return .channelOpenFailed
    }

    // MARK: Byte pumps

    /// Service every forward channel once. Called from `ioLoop`; returns true when it moved bytes.
    func pumpPortForwardChannels() -> Bool {
        // Channels being closed outlive the ones being read from, so they are
        // driven first and independently of whether any are still open.
        var didWork = drainClosingChannels()
        guard !forwardChannels.isEmpty else { return didWork }

        var buffer = [CChar](repeating: 0, count: Self.forwardBufferBytes)

        for state in Array(forwardChannels.values) {
            guard forwardChannels[state.id] != nil else { continue }

            // Remote -> local. One send at a time keeps a fast remote from queueing
            // unbounded data behind a slow local reader.
            if !state.sendInFlight {
                let bytesRead = libssh2_channel_read_ex(state.channel, 0, &buffer, buffer.count)
                if bytesRead > 0 {
                    let payload = Data(bytes: buffer, count: Int(bytesRead))
                    let id = state.id
                    state.sendInFlight = true
                    didWork = true
                    state.connection.send(
                        content: payload,
                        completion: .contentProcessed { [weak self] error in
                            Task { await self?.forwardSendFinished(id, error: error) }
                        }
                    )
                } else if bytesRead < 0, bytesRead != Int(LIBSSH2_ERROR_EAGAIN) {
                    noteTransportError(bytesRead)
                    logger.debug("portForward channel read failed: \(bytesRead)")
                    closeForwardChannel(state.id)
                    continue
                }
            }

            // Local -> remote.
            if !state.pendingToRemote.isEmpty {
                let written = writeToForwardChannel(state)
                if written < 0 {
                    closeForwardChannel(state.id)
                    continue
                }
                if written > 0 { didWork = true }
                if state.pendingToRemote.isEmpty { armForwardReceive(state.id) }
            }

            // The local side is done sending: tell the remote so it can answer and close.
            if state.localEOF, state.pendingToRemote.isEmpty, !state.sentEOF {
                let result = libssh2_channel_send_eof(state.channel)
                if result == 0 {
                    state.sentEOF = true
                    didWork = true
                } else if result != LIBSSH2_ERROR_EAGAIN {
                    closeForwardChannel(state.id)
                    continue
                }
            }

            // The remote closed its side and everything it sent has been handed over.
            if libssh2_channel_eof(state.channel) != 0, !state.sendInFlight {
                closeForwardChannel(state.id)
                didWork = true
            }
        }

        return didWork
    }

    /// Drain what the local side queued into the channel. Returns bytes written, or -1 on failure.
    private func writeToForwardChannel(_ state: PortForwardChannel) -> Int {
        var totalWritten = 0
        while !state.pendingToRemote.isEmpty {
            // The send queue is full: the next pass writes more (SSHSendQueue.swift).
            if sendQueue.pendingBytes > SSHSendQueue.backpressureBytes { break }
            let pendingCount = state.pendingToRemote.count
            let written = state.pendingToRemote.withUnsafeBytes { raw -> Int in
                guard let base = raw.baseAddress else { return -1 }
                return Int(libssh2_channel_write_ex(
                    state.channel,
                    0,
                    base.assumingMemoryBound(to: CChar.self),
                    pendingCount
                ))
            }
            if written > 0 {
                state.pendingToRemote.removeFirst(written)
                totalWritten += written
                continue
            }
            if written == Int(LIBSSH2_ERROR_EAGAIN) {
                break
            }
            noteTransportError(written)
            logger.debug("portForward channel write failed: \(written)")
            return -1
        }
        return totalWritten
    }

    private func armForwardReceive(_ id: UUID) {
        guard let state = forwardChannels[id], !state.receiveArmed, !state.localEOF else { return }
        state.receiveArmed = true
        state.connection.receive(
            minimumIncompleteLength: 1,
            maximumLength: Self.forwardBufferBytes
        ) { [weak self] data, _, isComplete, error in
            Task {
                await self?.forwardBytesFromLocal(
                    id,
                    data: data,
                    isComplete: isComplete,
                    error: error
                )
            }
        }
    }

    private func forwardBytesFromLocal(
        _ id: UUID,
        data: Data?,
        isComplete: Bool,
        error: NWError?
    ) {
        guard let state = forwardChannels[id] else { return }
        state.receiveArmed = false

        if let error {
            logger.debug(
                "portForward local read failed: \(error.localizedDescription, privacy: .public)"
            )
            closeForwardChannel(id)
            return
        }
        if let data, !data.isEmpty {
            state.pendingToRemote.append(data)
        }
        if isComplete {
            state.localEOF = true
        }
        // Nothing queued and the socket is still open: keep listening. Otherwise the io
        // loop drains what is queued and re-arms from there.
        if state.pendingToRemote.isEmpty, !state.localEOF {
            armForwardReceive(id)
        }
    }

    private func forwardSendFinished(_ id: UUID, error: NWError?) {
        guard let state = forwardChannels[id] else { return }
        state.sendInFlight = false
        if let error {
            logger.debug(
                "portForward local write failed: \(error.localizedDescription, privacy: .public)"
            )
            closeForwardChannel(id)
        }
    }

    private func closeForwardChannel(_ id: UUID) {
        guard let state = forwardChannels.removeValue(forKey: id) else { return }
        state.forward?.channelIds.remove(id)
        state.connection.cancel()
        retireChannel(state.channel)
    }

    /**
     * CDXC:RemoteMachines 2026-11-13 WHY:
     * Begin closing one channel (a forward, a command, a terminal, an upload). Both `libssh2_channel_close` and
     * `libssh2_channel_free` answer EAGAIN on a non-blocking session until the computer's CHANNEL_CLOSE has arrived;
     * ignoring that leaves the channel open on the computer for as long as the connection lives, and OpenSSH allows
     * 10 per connection. What does not finish at once is driven by the io loop until it does, however long that
     * takes: there is no deadline after which the entry is dropped (it used to be after 5 s, which leaked exactly the
     * channels the computer was slow to close). A close still unanswered after `stuckCloseSeconds` is reported as
     * stuck (`channelStats`); only a new connection frees the computer's side of it.
     */
    func retireChannel(_ channel: OpaquePointer, holdsCommandSlot: Bool = false, execRequestId: UUID? = nil) {
        let entry = ClosingChannel(channel: channel, holdsCommandSlot: holdsCommandSlot, execRequestId: execRequestId)
        if !advanceClose(entry, now: Date()) {
            closingChannels.append(entry)
            startIOLoop()
        }
    }

    /**
     * One step of one close; true once the channel is freed. libssh2 1.11.0's non-blocking close returns success as
     * soon as any packet arrives after our CLOSE went out, whichever channel it was for (channel.c, the `!rc` loop in
     * `_libssh2_channel_close`): a keep-alive reply made a close the computer never answered look finished. The
     * computer's CLOSE is therefore awaited separately (`wait_eof`, then `wait_closed`, both non-blocking) before the
     * exit status is read or the channel freed.
     */
    private func advanceClose(_ entry: ClosingChannel, now: Date) -> Bool {
        if !entry.closeReturned {
            let result = libssh2_channel_close(entry.channel)
            if entry.closeSentAt == nil { entry.closeSentAt = now }
            if result == LIBSSH2_ERROR_EAGAIN { return false }
            entry.closeReturned = true
            entry.closeFailed = result != 0
        }
        if !entry.closed {
            if !entry.closeFailed {
                let eof = libssh2_channel_wait_eof(entry.channel)
                if eof == LIBSSH2_ERROR_EAGAIN { return false }
                if eof == 0 {
                    let closed = libssh2_channel_wait_closed(entry.channel)
                    if closed == LIBSSH2_ERROR_EAGAIN { return false }
                    entry.closeFailed = closed != 0
                } else {
                    entry.closeFailed = true
                }
            }
            entry.closed = true
            if let requestId = entry.execRequestId {
                // A close that failed (the transport went) never saw the computer's CLOSE: no exit status.
                let clean = !entry.closeFailed && !transportDeadOrFailing
                completeClosedExec(requestId, channel: entry.channel, closedCleanly: clean)
            }
        }
        return libssh2_channel_free(entry.channel) != LIBSSH2_ERROR_EAGAIN
    }

    /// One pass over the channels still closing. Returns true when it moved one on.
    private func drainClosingChannels() -> Bool {
        guard !closingChannels.isEmpty else { return false }
        let now = Date()
        var didWork = false
        let entries = closingChannels
        var stillClosing: [ClosingChannel] = []
        for entry in entries {
            let wasClosed = entry.closed
            let wasReturned = entry.closeReturned
            if advanceClose(entry, now: now) {
                didWork = true
            } else {
                if entry.closed != wasClosed || entry.closeReturned != wasReturned { didWork = true }
                stillClosing.append(entry)
            }
        }
        closingChannels = stillClosing
        return didWork
    }
}
