//
//  SSHChannelOpens.swift
//  GhostexNative
//
//  Channel opens and starts whose caller stopped waiting, the turns of the requests on channels, and the
//  session-lifetime checks every suspended operation repeats.
//

import Foundation
import libssh2

/// An open libssh2 has started that nobody waits for any more. Only ever touched on the SSHConnection actor.
final class AbandonedChannelOpen {
    /// The channel-open claim it keeps until libssh2's open settles.
    let owner: UUID
    /// A command's open: it keeps its native command slot until then too.
    let holdsCommandSlot: Bool
    /// The same libssh2 call the opener made, with the same arguments (libssh2 resumes the session's open state).
    let resume: (OpaquePointer) -> OpaquePointer?
    let what: String
    let startedAt = Date()

    init(owner: UUID, holdsCommandSlot: Bool, what: String, resume: @escaping (OpaquePointer) -> OpaquePointer?) {
        self.owner = owner
        self.holdsCommandSlot = holdsCommandSlot
        self.what = what
        self.resume = resume
    }
}

/// A command's start that waits for its answer although nobody waits for the command any more.
struct AbandonedStart {
    /// The channel-answer claim it keeps until the answer came.
    let owner: UUID
    let channel: OpaquePointer
    let command: String
}

extension SSHConnection {
    /**
     * CDXC:RemoteMachines 2027-01-01 WHY:
     * Only one channel at a time may wait for the answer to a request (a terminal's steps, the start of a command or of
     * an upload). libssh2 1.11.0 takes the first such answer that arrives, whichever channel it is for, and when it was
     * another channel's the waiting call fails with -1 (packet.c `_libssh2_packet_requirev`). Since a terminal opens
     * without blocking, every command that started meanwhile failed that way ("Exec failed: -1", on a Mac).
     * The turn ends with the answer, also when the caller is gone by then: an answer that comes late would fail the next
     * one. Who needs the channel-open claim too takes that one first, and nobody who waits to open holds this one.
     * Opening a channel waits for other messages, so opens and requests do not disturb each other.
     * SEE-ALSO: SSHConnection.swift (`startShell`, `ensureExecChannelReady`), SSHUpload.swift.
     */
    func claimChannelAnswer(_ owner: UUID) -> Bool {
        guard let current = channelAnswerClaim else {
            channelAnswerClaim = owner
            return true
        }
        return current == owner
    }

    func releaseChannelAnswer(_ owner: UUID) {
        if channelAnswerClaim == owner { channelAnswerClaim = nil }
    }

    /// Waits for that turn; the caller releases it. One that is cancelled or too late never gets it.
    func awaitChannelAnswerClaim(_ owner: UUID, timeout: TimeInterval) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while true {
            try Task.checkCancellation()
            if claimChannelAnswer(owner) { return }
            if Date() >= deadline { throw SSHError.timeout }
            try await Task.sleep(nanoseconds: 2_000_000)
        }
    }

    /// Takes over a start whose caller settles now. Its channel closes once the computer answered, or libssh2 stopped
    /// waiting after its 60 s.
    func abandonStart(_ start: AbandonedStart) {
        abandonedStart = start
        startIOLoop()
    }

    /// Asks once more for the abandoned start's answer. Returns true when it is settled.
    func driveAbandonedStart() -> Bool {
        guard let start = abandonedStart, libssh2Session != nil,
            Self.startCommand(start.command, on: start.channel) != LIBSSH2_ERROR_EAGAIN else { return false }
        abandonedStart = nil
        releaseChannelAnswer(start.owner)
        retireChannel(start.channel, holdsCommandSlot: true)
        return true
    }

    /**
     * CDXC:RemoteMachines 2026-11-14 WHY:
     * libssh2 keeps a channel open's state on the session, not on the channel, and the next open call on the session
     * resumes it whatever the call (channel.c `_libssh2_channel_open`). A command whose deadline passed, a forward's
     * open that timed out and an upload that was cancelled used to release the channel-open claim mid-open, so the
     * next opener (maybe of another type) adopted the old open: it could wait the old open's timeout, get the old
     * channel, and the late channel was never closed. The caller still settles at once; the open itself is handed
     * here, keeps the claim (and a command's native slot), and is driven by the io loop with the same libssh2 call
     * until it settles: a channel that opens late is closed without running anything, a failure just ends it.
     * An abandoned open that has not settled after `abandonedOpenLimit` ends the transport instead: a resumed call is
     * not always bounded by libssh2 (an SCP upload's startup waits for the remote scp's acknowledgement, which a stuck
     * remote never sends), and an eternal claim would stop every later terminal, command and forward.
     * SEE-ALSO: SSHConnection.swift (`finishExecRequest`, the uploads), SSHPortForward.swift (`openDirectChannel`).
     */
    func abandonOpen(_ open: AbandonedChannelOpen) {
        logger.info("finishing the channel open for \(open.what, privacy: .public) in the background")
        abandonedOpens.append(open)
        startIOLoop()
    }

    /// One pass over the abandoned opens. Returns true when one settled.
    func driveAbandonedOpens() -> Bool {
        guard !abandonedOpens.isEmpty, let session = libssh2Session else { return false }
        var moved = false
        let now = Date()
        for open in abandonedOpens {
            if now.timeIntervalSince(open.startedAt) >= Self.abandonedOpenLimit {
                settleAbandonedOpen(open)
                markTransportDead("the channel open for \(open.what) did not finish in \(Int(Self.abandonedOpenLimit)) s")
                return true
            }
            if let channel = open.resume(session) {
                settleAbandonedOpen(open)
                retireChannel(channel, holdsCommandSlot: open.holdsCommandSlot)
                moved = true
            } else if libssh2_session_last_errno(session) != LIBSSH2_ERROR_EAGAIN {
                settleAbandonedOpen(open)
                moved = true
            }
        }
        return moved
    }

    /// libssh2's own open timeout; past it an abandoned open is not going to settle.
    static var abandonedOpenLimit: TimeInterval {
        #if GHOSTEX_SSH_HARNESS
        if harnessAbandonedOpenLimit > 0 { return harnessAbandonedOpenLimit }
        #endif
        return 60
    }

    private func settleAbandonedOpen(_ open: AbandonedChannelOpen) {
        abandonedOpens.removeAll { $0 === open }
        releaseChannelOpen(open.owner)
        releaseChannelAnswer(open.owner)
    }

    /**
     * The session as it was when an operation began, after a suspension: a disconnect or a dead transport in between
     * freed it (and every channel on it), so the operation must not touch the pointers it holds.
     */
    func liveSession(since generation: Int) throws -> OpaquePointer {
        guard sessionGeneration == generation, !transportDeadOrFailing, let session = libssh2Session else {
            throw SSHError.notConnected
        }
        return session
    }
}
