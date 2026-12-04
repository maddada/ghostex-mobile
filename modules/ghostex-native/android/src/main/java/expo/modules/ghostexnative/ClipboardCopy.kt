package expo.modules.ghostexnative

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.util.Log

private const val LOG_TAG = "GhostexClipboard"

/**
 * CDXC:Clipboard 2026-12-03 WHY: the terminal's Select All now takes the whole history (up to 20,000 rows), and Android
 * hands a clip to the system clipboard in one Binder transaction of about 1 MB at most; a bigger one makes
 * `setPrimaryClip` throw, which crashed the app from Copy. The terminal's Copy and a chat message's Copy both go through
 * here, and a copy that fails shows a short notice in the same AlertDialog the terminal uses for the unsafe-paste
 * question instead.
 */
internal fun copyPlainTextOrSayTooMuch(context: Context?, activity: Activity?, label: String?, text: String) {
  if (text.isEmpty()) return
  val clipboard = context?.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
  try {
    clipboard.setPrimaryClip(ClipData.newPlainText(label, text))
  } catch (error: RuntimeException) {
    Log.w(LOG_TAG, "Copy of ${text.length} characters failed", error)
    if (activity == null) return
    AlertDialog.Builder(activity)
      .setTitle("Too much text to copy")
      .setMessage("Select less, then copy again.")
      .setPositiveButton("OK", null)
      .show()
  }
}
