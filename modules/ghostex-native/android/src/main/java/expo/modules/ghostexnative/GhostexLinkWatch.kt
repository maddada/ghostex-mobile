package expo.modules.ghostexnative

import java.util.concurrent.ScheduledFuture

/**
 * Measures one connection's round trip and says when it stopped answering, while the app is in front.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * A link that died without a word was noticed by the 65 s watchdog (`GhostexSshLiveness`) or by a request running into
 * its own timeout, so a phone that had changed networks sat on a dead chat for many seconds. Here the computer is asked
 * for one tiny answer when something was sent and nothing came back, or after 5 s of quiet, and an answer that is
 * overdue by the link's own measure is reported (`onLinkSilent`). Nothing is closed: a slow link can still answer, and
 * the phone dials a replacement beside it. In the background this is off, and only the keep-alive of the settings runs,
 * so a pocketed phone sends no more than before.
 * SEE-ALSO: modules/ghostex-native/ios/SSH/SSHLinkWatch.swift
 */
internal class GhostexLinkWatch(
  private val traffic: Traffic,
  private val clock: () -> Long,
  private val schedule: (Long, () -> Unit) -> ScheduledFuture<*>,
  /** Asks the computer for an answer; must not block. The answer shows as a byte read. */
  private val ask: () -> Unit,
  private val onSilent: (silent: Boolean, silentMs: Long) -> Unit
) {
  /** When the socket last read and wrote, on [clock]. */
  interface Traffic {
    val lastReadAt: Long
    val lastWriteAt: Long
  }

  private var inFront = false
  private var stopped = false
  private var askedAt = 0L
  private var reportedAt = 0L
  private var next: ScheduledFuture<*>? = null
  private var nextAt = 0L

  /** The smoothed round trip, null before the first answer. */
  @Volatile
  var rttMs: Double? = null
    private set

  fun noteRoundTrip(ms: Long) {
    synchronized(this) { rttMs = rttMs?.let { it + (ms - it) / 8 } ?: ms.toDouble() }
  }

  /** In front the link is watched; coming to the front also asks at once. */
  fun setInFront(front: Boolean) {
    synchronized(this) {
      if (stopped || inFront == front) return
      inFront = front
      if (!front) {
        next?.cancel(false)
        askedAt = 0
        return
      }
    }
    checkNow()
  }

  /** Asks now, for a network that changed or an app that came back. */
  fun checkNow() {
    synchronized(this) {
      if (stopped || !inFront || askedAt != 0L) return
      askedAt = clock()
      later(answerLimitMs())
    }
    ask()
  }

  /** Something was sent: its answer is due sooner than the quiet check. */
  fun noteWrite() {
    synchronized(this) {
      if (!stopped && inFront && askedAt == 0L && nextAt - clock() > unansweredMs()) later(unansweredMs())
    }
  }

  fun stop() {
    synchronized(this) {
      stopped = true
      next?.cancel(false)
    }
  }

  private fun answerLimitMs(): Long = maxOf(MIN_ANSWER_MS, ((rttMs ?: 0.0) * 3).toLong())

  private fun unansweredMs(): Long = maxOf(MIN_ANSWER_MS, ((rttMs ?: 0.0) * 2).toLong())

  private fun later(delayMs: Long) {
    next?.cancel(false)
    nextAt = clock() + delayMs
    next = schedule(delayMs) { tick() }
  }

  private fun tick() {
    var askNow = false
    var report: Boolean? = null
    var silentMs = 0L
    synchronized(this) {
      if (stopped || !inFront) return
      val now = clock()
      val read = traffic.lastReadAt
      silentMs = now - read
      if (reportedAt != 0L && read > reportedAt) {
        reportedAt = 0
        report = false
      }
      if (askedAt != 0L && read >= askedAt) askedAt = 0
      when {
        askedAt != 0L -> {
          val left = askedAt + answerLimitMs() - now
          if (left <= 0 && reportedAt == 0L) {
            reportedAt = now
            report = true
          }
          // Once reported, only the link's return is of interest.
          later(if (reportedAt != 0L) MIN_ANSWER_MS / 2 else left)
        }
        else -> {
          val due = if (traffic.lastWriteAt > read) traffic.lastWriteAt + unansweredMs() else read + QUIET_MS
          if (now >= due) {
            askedAt = now
            askNow = true
            later(answerLimitMs())
          } else {
            later(due - now)
          }
        }
      }
    }
    if (askNow) ask()
    report?.let { onSilent(it, if (it) silentMs else 0) }
  }

  companion object {
    /** The least an answer gets, however short the round trip was before. */
    private const val MIN_ANSWER_MS = 1_000L

    /** How long a link in front may be quiet before it is asked. */
    private const val QUIET_MS = 5_000L
  }
}
