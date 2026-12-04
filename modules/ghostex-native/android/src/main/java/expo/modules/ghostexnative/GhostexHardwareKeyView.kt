package expo.modules.ghostexnative

import android.content.Context
import android.text.Editable
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.inputmethod.BaseInputConnection
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Catches hardware keyboard Return and Ctrl/Meta+Return in the chat box without changing the
 * on-screen keyboard (Q5440).
 *
 * When `enterSends` is true, plain hardware Return sends (`onHardwareSend`) and Shift+Return falls
 * through to the child `EditText` to insert a newline (Ctrl/Meta+Return also sends). When
 * `enterSends` is false, plain Return falls through to insert a newline and Ctrl/Meta+Return sends.
 * Virtual/on-screen keyboard events and active IME composition spans are never intercepted.
 */
class GhostexHardwareKeyView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onHardwareSend by EventDispatcher()

  var enterSends: Boolean = true
  private var consumedEnterDown: Boolean = false

  init {
    clipChildren = false
    clipToPadding = false
  }

  // Yoga lays the children out; LinearLayout must not measure or place them again.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val keyCode = event.keyCode
    if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
      if (event.action == KeyEvent.ACTION_UP && consumedEnterDown) {
        consumedEnterDown = false
        return true
      }
      if (event.action == KeyEvent.ACTION_DOWN && isHardwareKeyboardEvent(event)) {
        val focused = findFocus() as? EditText
        if (focused != null && !isComposing(focused.text)) {
          val shift = event.isShiftPressed
          val alt = event.isAltPressed
          val primary = event.isCtrlPressed || event.isMetaPressed
          val plain = !shift && !alt && !primary
          val primaryOnly = primary && !shift && !alt
          if (primaryOnly || (enterSends && plain)) {
            if (event.repeatCount == 0) {
              consumedEnterDown = true
              onHardwareSend(emptyMap())
            }
            return true
          }
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun isHardwareKeyboardEvent(event: KeyEvent): Boolean {
    if ((event.flags and KeyEvent.FLAG_SOFT_KEYBOARD) != 0) return false
    if (event.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD) return false
    val device = event.device ?: return false
    if (device.isVirtual) return false
    return (device.sources and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD
  }

  private fun isComposing(text: Editable?): Boolean {
    if (text == null) return false
    return BaseInputConnection.getComposingSpanStart(text) >= 0
  }
}
