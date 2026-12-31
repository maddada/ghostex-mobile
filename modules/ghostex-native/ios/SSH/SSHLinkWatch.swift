//
//  SSHLinkWatch.swift
//  GhostexNative
//
//  Measures one connection's round trip and says when it stopped answering, while the app is in front.
//

import Foundation
import libssh2

/**
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * A link that died without a word was noticed after about a minute (`SSHConnection.checkLiveness`) or by a request
 * running into its own timeout, so a phone that had changed networks sat on a dead chat for many seconds. Here the
 * computer is asked for one tiny answer when something was sent and nothing came back, or after 5 s of quiet, and an
 * answer that is overdue by the link's own measure is reported (`onLinkSilent`). Nothing is closed: a slow link can
 * still answer, and the phone dials a replacement beside it. In the background this is off.
 * SEE-ALSO: modules/ghostex-native/android/src/main/java/expo/modules/ghostexnative/GhostexLinkWatch.kt
 */
final class SSHLinkWatch: @unchecked Sendable {
    /// The least an answer gets, however short the round trip was before.
    private static let minAnswerMs = 1_000
    /// How long a link in front may be quiet before it is asked.
    private static let quietMs = 5_000

    private let context: SSHSessionContext
    private let queue = DispatchQueue(label: "app.ghostex.mobile.linkwatch", qos: .userInitiated)
    private let lock = NSLock()
    private var ask: (() -> Void)?
    private var onSilent: ((Bool, Int) -> Void)?
    private var inFront = false
    private var stopped = false
    private var askedAt: Int?
    private var reported = false
    private var next: DispatchWorkItem?
    private var nextAt = 0
    private var smoothed: Double?

    init(context: SSHSessionContext) {
        self.context = context
    }

    /// `ask` requests an answer from the computer and must not block; the answer shows as a byte read.
    func start(ask: @escaping () -> Void, onSilent: @escaping (_ silent: Bool, _ silentMs: Int) -> Void) {
        lock.lock()
        self.ask = ask
        self.onSilent = onSilent
        lock.unlock()
        context.onWrite = { [weak self] in self?.noteWrite() }
    }

    /// The smoothed round trip, nil before the first answer.
    var rttMs: Double? {
        lock.lock()
        defer { lock.unlock() }
        return smoothed
    }

    func noteRoundTrip(_ ms: Int) {
        lock.lock()
        defer { lock.unlock() }
        smoothed = smoothed.map { $0 + (Double(ms) - $0) / 8 } ?? Double(ms)
    }

    /// In front the link is watched; coming to the front also asks at once.
    func setInFront(_ front: Bool) {
        lock.lock()
        guard !stopped, inFront != front else {
            lock.unlock()
            return
        }
        inFront = front
        if !front {
            next?.cancel()
            askedAt = nil
        }
        lock.unlock()
        if front { checkNow() }
    }

    /// Asks now, for a network that changed or an app that came back.
    func checkNow() {
        lock.lock()
        guard !stopped, inFront, askedAt == nil, let ask else {
            lock.unlock()
            return
        }
        askedAt = sshUptimeMs()
        laterLocked(answerLimitLocked)
        lock.unlock()
        ask()
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        stopped = true
        next?.cancel()
        ask = nil
        onSilent = nil
    }

    /// Something was sent: its answer is due sooner than the quiet check.
    private func noteWrite() {
        lock.lock()
        defer { lock.unlock() }
        if !stopped, inFront, askedAt == nil, nextAt - sshUptimeMs() > unansweredLocked { laterLocked(unansweredLocked) }
    }

    private var answerLimitLocked: Int { max(Self.minAnswerMs, Int((smoothed ?? 0) * 3)) }
    private var unansweredLocked: Int { max(Self.minAnswerMs, Int((smoothed ?? 0) * 2)) }

    private func laterLocked(_ delayMs: Int) {
        next?.cancel()
        nextAt = sshUptimeMs() + delayMs
        let work = DispatchWorkItem { [weak self] in self?.tick() }
        next = work
        queue.asyncAfter(deadline: .now() + .milliseconds(max(0, delayMs)), execute: work)
    }

    private func tick() {
        lock.lock()
        guard !stopped, inFront else {
            lock.unlock()
            return
        }
        let now = sshUptimeMs()
        let read = context.lastInboundAt
        var tell: Bool?
        var askNow = false
        if let asked = askedAt, read >= asked {
            askedAt = nil
            if reported {
                reported = false
                tell = false
            }
        }
        if let asked = askedAt {
            let left = asked + answerLimitLocked - now
            if left <= 0, !reported {
                reported = true
                tell = true
            }
            // Once reported, only the link's return is of interest.
            laterLocked(reported ? Self.minAnswerMs / 2 : left)
        } else {
            let written = context.lastOutboundAt
            let due = written > read ? written + unansweredLocked : read + Self.quietMs
            if now >= due {
                askedAt = now
                askNow = true
                laterLocked(answerLimitLocked)
            } else {
                laterLocked(due - now)
            }
        }
        let ask = self.ask
        let onSilent = self.onSilent
        lock.unlock()
        if askNow { ask?() }
        if let tell { onSilent?(tell, tell ? now - read : 0) }
    }
}

extension SSHConnection {
    /// A ping of the link watch; far beyond any answer the watch waits for.
    private static var watchPingTimeout: TimeInterval { 30 }

    /// From here on the link is watched whenever the app is in front.
    func watchLink(onSilent: @escaping @Sendable (_ silent: Bool, _ silentMs: Int) -> Void) {
        linkWatch.start(
            ask: { [weak self] in
                Task { _ = try? await self?.measureRoundTrip(timeout: Self.watchPingTimeout) }
            },
            onSilent: onSilent
        )
    }

    /**
     * One round trip to the computer's SSH server, in milliseconds: a session channel that runs nothing is opened and
     * closed again. libssh2 has no other question whose answer can be told from other traffic, and its keep-alive goes
     * out at most every other second. A refused open is an answer too.
     */
    func measureRoundTrip(timeout: TimeInterval) async throws -> Int {
        guard isConnected else { throw SSHError.notConnected }
        let deadline = Date().addingTimeInterval(timeout)
        let generation = sessionGeneration
        // Another open under way asks the computer the same; this one waits for its turn within its own time.
        let opener = try await awaitChannelOpenClaim(timeout: timeout)
        let startedAt = sshUptimeMs()
        while true {
            let session: OpaquePointer
            do {
                session = try liveSession(since: generation)
            } catch {
                releaseChannelOpen(opener)
                throw error
            }
            if let channel = Self.openSessionChannel(session) {
                releaseChannelOpen(opener)
                retireChannel(channel)
                break
            }
            let lastError = libssh2_session_last_errno(session)
            if lastError == LIBSSH2_ERROR_EAGAIN {
                if Date() >= deadline {
                    // Finished without this caller, like any open (SSHChannelOpens.swift); nothing is closed.
                    abandonOpen(AbandonedChannelOpen(owner: opener, holdsCommandSlot: false, what: "a ping") { session in
                        Self.openSessionChannel(session)
                    })
                    throw SSHError.timeout
                }
                await waitForSocket()
                continue
            }
            releaseChannelOpen(opener)
            if lastError == LIBSSH2_ERROR_CHANNEL_FAILURE { break }
            noteTransportError(Int(lastError))
            throw SSHError.notConnected
        }
        let ms = sshUptimeMs() - startedAt
        linkWatch.noteRoundTrip(ms)
        return ms
    }

    /// `linkStats`; nil once the transport is gone. It never waits for the connection's other work: a terminal's start can
    /// hold that up for seconds, and without an answer here the link would pass for silent.
    nonisolated func linkStats() -> [String: Any]? {
        guard sendQueue.failureReason == nil else { return nil }
        return [
            "rttMs": linkWatch.rttMs.map { $0 as Any } ?? NSNull(),
            "silentMs": sshUptimeMs() - sessionContext.lastInboundAt,
            "bytesIn": sessionContext.inboundBytes,
            "bytesOut": sessionContext.outboundBytes,
        ]
    }
}
