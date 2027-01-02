package expo.modules.ghostexnative

import java.net.SocketTimeoutException
import java.util.concurrent.TimeoutException

/**
 * What one `connect` did and how long each part took: `dialReport` (`DialReport` in GhostexNative.types.ts), which the
 * phone's timings read. Numbers and fixed words only, so it can go into a log as it is.
 */
internal class GhostexDialSteps(private val clock: () -> Long = { System.nanoTime() / 1_000_000 }) {
  class Step internal constructor(val name: String, val startMs: Long) {
    var ms: Long? = null
      internal set
    var outcome: String? = null
      internal set
  }

  private val startedAt = clock()
  private val steps = ArrayList<Step>()
  private var totalMs: Long? = null
  private var ending: String? = null

  @Volatile var tunnelReused: Boolean? = null
  @Volatile var tunnelAddress: Int? = null
  @Volatile var kex: String? = null
  @Volatile var cipher: String? = null

  @Synchronized
  fun begin(name: String): Step = Step(name, clock() - startedAt).also { steps.add(it) }

  /** The first end counts: a step the dial's own end closed keeps that outcome. */
  @Synchronized
  fun end(step: Step, outcome: String) {
    if (step.outcome != null) return
    step.ms = clock() - startedAt - step.startMs
    step.outcome = outcome
  }

  fun <T> run(name: String, work: () -> T): T {
    val step = begin(name)
    try {
      return work().also { end(step, OK) }
    } catch (error: Throwable) {
      end(step, outcomeOf(error))
      throw error
    }
  }

  /** Ends the dial; steps still running end with it. */
  @Synchronized
  fun finish(outcome: String) {
    if (totalMs != null) return
    totalMs = clock() - startedAt
    ending = outcome
    // A forward opened together with the sign-in may still wait for its answer when the connect itself is done.
    if (outcome != OK) for (step in steps) end(step, outcome)
  }

  @Synchronized
  fun report(): Map<String, Any?> = buildMap {
    put(
      "steps",
      steps.map { mapOf("name" to it.name, "startMs" to it.startMs, "ms" to it.ms, "outcome" to it.outcome) }
    )
    put("totalMs", totalMs)
    tunnelReused?.let { put("tunnelReused", it) }
    tunnelAddress?.let { put("tunnelAddress", it) }
    kex?.let { put("kex", it) }
    cipher?.let { put("cipher", it) }
  }

  companion object {
    const val OK = "ok"
    const val FAILED = "failed"
    const val CANCELLED = "cancelled"
    const val TIMEOUT = "timeout"

    fun outcomeOf(error: Throwable): String {
      var current: Throwable? = error
      var hops = 0
      while (current != null && hops < 12) {
        if (current is SocketTimeoutException || current is TimeoutException) return TIMEOUT
        if (current is GhostexException) {
          if (current.errorCode == GhostexErrorCode.CANCELLED) return CANCELLED
          if (current.errorCode == GhostexErrorCode.TIMEOUT) return TIMEOUT
        }
        current = current.cause
        hops++
      }
      return FAILED
    }
  }
}
