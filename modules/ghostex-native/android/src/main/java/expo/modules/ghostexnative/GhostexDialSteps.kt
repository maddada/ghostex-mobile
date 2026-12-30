package expo.modules.ghostexnative

import android.os.SystemClock

/** When each step of one connect began and how long it took, for the phone's connection timings (`dialReport`). */
internal class GhostexDialSteps {
  private class Step(val name: String, val startMs: Long) {
    var ms: Long? = null
    var outcome: String? = null
  }

  private val began = SystemClock.elapsedRealtime()
  private val steps = ArrayList<Step>()
  private var totalMs: Long? = null

  private fun now(): Long = SystemClock.elapsedRealtime() - began

  @Synchronized
  fun begin(name: String) {
    steps.add(Step(name, now()))
  }

  /** Ends the step under way, when there is one. */
  @Synchronized
  fun end(outcome: String) {
    val step = steps.lastOrNull()?.takeIf { it.outcome == null } ?: return
    step.ms = now() - step.startMs
    step.outcome = outcome
  }

  @Synchronized
  fun finish(error: Exception?) {
    val timedOut = generateSequence(error as Throwable?) { it.cause }.take(8).any { it is java.net.SocketTimeoutException }
    end(if (error == null) "ok" else if (timedOut) "timeout" else "failed")
    totalMs = now()
  }

  @Synchronized
  fun report(): Map<String, Any?> = mapOf(
    "steps" to steps.map { mapOf("name" to it.name, "startMs" to it.startMs, "ms" to it.ms, "outcome" to it.outcome) },
    "totalMs" to totalMs
  )
}
