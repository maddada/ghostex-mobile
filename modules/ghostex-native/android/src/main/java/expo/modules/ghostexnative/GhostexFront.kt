package expo.modules.ghostexnative

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.facebook.react.ReactActivity

/**
 * Whether the app's screen is open or about to be, known before the app's script runs.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * React Native calls the app `background` until its own part is ready, which is often after the script's first line. The
 * early dial (src/remote/earlyConnect.ts) then took a tap on the app for a start in the background, for a notification,
 * and began only once the whole script had loaded. A notification or a service opens no screen, so it stays null there.
 */
internal object GhostexFront {
  /** The app's screens in front and when each came there; for a moment there are two, when one takes the other's place. */
  private val screens = HashMap<Any, Long>()

  /** From `Application.onCreate`, so that no screen opens before it. [onFirst] runs as the first one opens. */
  fun watch(application: Application, onFirst: () -> Unit) {
    var first: (() -> Unit)? = onFirst
    application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: Activity, state: Bundle?) = shown(activity)
      override fun onActivityStarted(activity: Activity) = shown(activity)
      override fun onActivityStopped(activity: Activity) = gone(activity)
      override fun onActivityDestroyed(activity: Activity) = gone(activity)
      override fun onActivityResumed(activity: Activity) = Unit
      override fun onActivityPaused(activity: Activity) = Unit
      override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit

      // A tapped notification passes through a screen of its own that shows nothing.
      private fun shown(activity: Activity) {
        if (activity !is ReactActivity) return
        opened(activity, System.currentTimeMillis())
        first?.invoke()
        first = null
      }

      private fun gone(activity: Activity) = closed(activity)
    })
  }

  @Synchronized
  fun opened(screen: Any, at: Long) {
    screens.putIfAbsent(screen, at)
  }

  @Synchronized
  fun closed(screen: Any) {
    screens.remove(screen)
  }

  /** When the app's screen came to the front, in ms since 1970; null when none is there. */
  @Synchronized
  fun since(): Long? = screens.values.minOrNull()
}
