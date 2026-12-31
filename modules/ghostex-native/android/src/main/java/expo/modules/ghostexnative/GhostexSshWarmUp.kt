package expo.modules.ghostexnative

import android.os.Process

/**
 * Loads the crypto library and the SSH code as the app's screen opens, before the app's script can dial.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * The first dial of a start loaded them itself and was often still at it when the computer had answered: 0.2 to 0.4 s in
 * recorded starts, and next to nothing in later dials. The app's script loads at the same time and goes first, so this
 * runs at the lowest priority, but only until a dial needs it ([needed]): such a thread gets hardly any processor time,
 * and the dial would wait for what it has locked.
 */
internal object GhostexSshWarmUp {
  /** The thread that loads, while it does. */
  private var thread: Int? = null
  private var isNeeded = false

  fun start() {
    Thread({
      if (begin()) {
        // What fails here fails again, with its reason, in the dial.
        runCatching { GhostexSshConnection.load() }
        end()
      }
    }, "GhostexSshWarmUp").apply { isDaemon = true }.start()
  }

  /** A dial loads the same now. */
  @Synchronized
  fun needed() {
    isNeeded = true
    thread?.let { Process.setThreadPriority(it, Process.THREAD_PRIORITY_DEFAULT) }
  }

  @Synchronized
  private fun begin(): Boolean {
    if (isNeeded) return false
    Process.setThreadPriority(Process.THREAD_PRIORITY_LOWEST)
    thread = Process.myTid()
    return true
  }

  @Synchronized
  private fun end() {
    thread = null
  }
}
