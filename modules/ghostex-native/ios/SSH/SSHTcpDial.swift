//
//  SSHTcpDial.swift
//  GhostexNative
//
//  Opens the TCP connection of one dial: every address of the host, a moment apart, and the first that answers wins.
//

import Foundation

/**
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * The addresses of a name were tried one after the other, each for the whole time, so a computer whose name also has an
 * IPv6 address the phone cannot reach cost 20 s before its IPv4 address was asked. A first packet that gets lost costs
 * a second before the system sends it again, so an address that has not answered after `retryMs` is asked once more
 * beside the first try. `cancel` ends the dial at once in every phase, the name lookup included, which the system
 * itself cannot interrupt.
 * SEE-ALSO: modules/ghostex-native/android/src/main/java/expo/modules/ghostexnative/GhostexTcpDial.kt
 */
final class SSHTcpDial: @unchecked Sendable {
    private struct Address: Equatable {
        let family: Int32
        let bytes: [UInt8]
    }

    /// Between two addresses of one name (RFC 8305 names 250 ms).
    private static let staggerMs = 250
    /// Before an address that stays silent is asked a second time; the system itself waits a second.
    private static let retryMs = 400

    private let lock = NSLock()
    private var cancelled = false
    private var found: Result<[Address], SSHError>?
    /// Written to when the lookup ended or the dial was called off: it wakes the dial's `poll`.
    private var wakeEnd: Int32 = -1

    func cancel() {
        lock.lock()
        defer { lock.unlock() }
        cancelled = true
        wakeLocked()
    }

    /// Blocks until the socket is up; the caller owns it.
    func connect(host: String, port: Int, timeout: TimeInterval) throws -> Int32 {
        let deadline = sshUptimeMs() + max(1, Int(timeout * 1000))
        var ends: [Int32] = [-1, -1]
        guard Darwin.pipe(&ends) == 0 else { throw Self.error(errno) }
        let wake = ends[0]
        lock.lock()
        wakeEnd = ends[1]
        lock.unlock()
        defer {
            lock.lock()
            wakeEnd = -1
            lock.unlock()
            Darwin.close(ends[0])
            Darwin.close(ends[1])
        }

        let lookup = Thread { [self] in
            let result = Self.lookUp(host: host, port: port)
            lock.lock()
            defer { lock.unlock() }
            found = result
            wakeLocked()
        }
        lookup.name = "app.ghostex.mobile.lookup"
        lookup.start()
        let addresses = try waitForAddresses(wake: wake, deadline: deadline)

        // Each address once, then each once more: only a try whose first packet got lost is still open by then.
        var tries = addresses.map { ($0, Self.staggerMs) } + addresses.map { ($0, Self.retryMs) }
        var open: [Int32] = []
        defer { for socket in open { Darwin.close(socket) } }
        var nextTryAt = sshUptimeMs()
        var failure: Int32?

        while true {
            try throwIfCancelled()
            let now = sshUptimeMs()
            if now >= deadline { throw failure.map(Self.error) ?? SSHError.timeout }
            while !tries.isEmpty, open.isEmpty || now >= nextTryAt {
                // An address that refused is not asked again; one that only stays silent is.
                if failure != nil, tries.count <= addresses.count {
                    tries.removeAll()
                    break
                }
                let address = tries.removeFirst().0
                nextTryAt = now + (tries.first?.1 ?? Self.retryMs)
                switch Self.start(address) {
                case .success(let socket): open.append(socket)
                case .failure(let code): failure = failure ?? code.value
                }
            }
            if open.isEmpty { throw Self.error(failure ?? ETIMEDOUT) }

            let until = tries.isEmpty ? deadline : min(deadline, nextTryAt)
            for socket in Self.wait(wake: wake, sockets: open, milliseconds: until - now) {
                open.removeAll { $0 == socket }
                let code = Self.outcome(of: socket)
                if code == 0 {
                    // As a blocking `connect` leaves it: libssh2 sets the mode it wants itself.
                    _ = fcntl(socket, F_SETFL, fcntl(socket, F_GETFL) & ~O_NONBLOCK)
                    return socket
                }
                Darwin.close(socket)
                failure = failure ?? code
            }
        }
    }

    // MARK: Parts

    private func wakeLocked() {
        guard wakeEnd >= 0 else { return }
        var byte: UInt8 = 1
        _ = Darwin.write(wakeEnd, &byte, 1)
    }

    private func throwIfCancelled() throws {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { throw SSHError.cancelled }
    }

    private func waitForAddresses(wake: Int32, deadline: Int) throws -> [Address] {
        while true {
            try throwIfCancelled()
            lock.lock()
            let result = found
            lock.unlock()
            if let result { return try result.get() }
            let left = deadline - sshUptimeMs()
            if left <= 0 { throw SSHError.timeout }
            _ = Self.wait(wake: wake, sockets: [], milliseconds: left)
        }
    }

    private static func lookUp(host: String, port: Int) -> Result<[Address], SSHError> {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        hints.ai_protocol = IPPROTO_TCP
        var result: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, String(port), &hints, &result) == 0, let first = result else {
            return .failure(.connectionFailed("Failed to resolve host: \(host)"))
        }
        defer { freeaddrinfo(first) }
        var all: [Address] = []
        var next: UnsafeMutablePointer<addrinfo>? = first
        while let current = next {
            next = current.pointee.ai_next
            guard let raw = current.pointee.ai_addr else { continue }
            let bytes = [UInt8](UnsafeRawBufferPointer(start: raw, count: Int(current.pointee.ai_addrlen)))
            let address = Address(family: current.pointee.ai_family, bytes: bytes)
            if !all.contains(address) { all.append(address) }
        }
        return .success(inOrder(all))
    }

    /// The system's order, with the two address families taking turns.
    private static func inOrder(_ all: [Address]) -> [Address] {
        guard let first = all.first else { return all }
        let same = all.filter { $0.family == first.family }
        let other = all.filter { $0.family != first.family }
        return (0..<max(same.count, other.count)).flatMap { at in
            [at < same.count ? same[at] : nil, at < other.count ? other[at] : nil].compactMap { $0 }
        }
    }

    private struct Errno: Error {
        let value: Int32
    }

    /// Begins one try; its end shows in `wait`.
    private static func start(_ address: Address) -> Result<Int32, Errno> {
        let socket = Darwin.socket(address.family, SOCK_STREAM, IPPROTO_TCP)
        guard socket >= 0 else { return .failure(Errno(value: errno)) }
        _ = fcntl(socket, F_SETFL, fcntl(socket, F_GETFL) | O_NONBLOCK)
        let result = address.bytes.withUnsafeBytes { raw -> Int32 in
            guard let base = raw.baseAddress else { return -1 }
            return Darwin.connect(socket, base.assumingMemoryBound(to: sockaddr.self), socklen_t(raw.count))
        }
        if result == 0 || errno == EINPROGRESS { return .success(socket) }
        let code = errno
        Darwin.close(socket)
        return .failure(Errno(value: code))
    }

    /// The sockets whose try ended, or none when the time passed or the dial was woken.
    private static func wait(wake: Int32, sockets: [Int32], milliseconds: Int) -> [Int32] {
        var entries = [pollfd(fd: wake, events: Int16(POLLIN), revents: 0)]
        entries += sockets.map { pollfd(fd: $0, events: Int16(POLLOUT), revents: 0) }
        guard poll(&entries, nfds_t(entries.count), Int32(clamping: max(0, milliseconds))) > 0 else { return [] }
        if entries[0].revents != 0 {
            var bytes = [UInt8](repeating: 0, count: 8)
            _ = Darwin.read(wake, &bytes, bytes.count)
        }
        return entries.dropFirst().filter { $0.revents != 0 }.map(\.fd)
    }

    /// 0 when the socket is connected, else why it is not.
    private static func outcome(of socket: Int32) -> Int32 {
        var code: Int32 = 0
        var length = socklen_t(MemoryLayout<Int32>.size)
        guard getsockopt(socket, SOL_SOCKET, SO_ERROR, &code, &length) == 0 else { return errno }
        if code != 0 { return code }
        var peer = sockaddr_storage()
        var peerLength = socklen_t(MemoryLayout<sockaddr_storage>.size)
        let result = withUnsafeMutablePointer(to: &peer) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { getpeername(socket, $0, &peerLength) }
        }
        return result == 0 ? 0 : errno
    }

    private static func error(_ code: Int32) -> SSHError {
        let message = String(cString: strerror(code))
        switch code {
        case ECONNREFUSED: return .connectionRefused(message)
        case ETIMEDOUT: return .timeout
        default: return .connectionFailed(message)
        }
    }
}

/// Lets another thread end the dial's step that runs now, and refuses the ones after it.
final class SSHDialStop: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    private var stop: (() -> Void)?

    var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    func begin(_ stop: @escaping () -> Void) throws {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { throw SSHError.cancelled }
        self.stop = stop
    }

    func end() {
        lock.lock()
        defer { lock.unlock() }
        stop = nil
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let stop = self.stop
        lock.unlock()
        stop?()
    }
}
