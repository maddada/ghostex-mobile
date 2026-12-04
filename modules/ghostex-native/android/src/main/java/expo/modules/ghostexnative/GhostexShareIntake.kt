package expo.modules.ghostexnative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File

/**
 * Share into Ghostex on Android: the share sheet's intent (ACTION_SEND or ACTION_SEND_MULTIPLE, app.json's intent
 * filters) read into the items the chat picker shows (`takeSharedItems`). Shared files are copied into the app's cache
 * at once, because the sharing app's read grant ends with the intent; the chat's upload then reads the copy.
 *
 * An intent is read once: the activity's own intent is replaced after it is read, so turning the phone or coming
 * back to the app does not offer the share again.
 * CDXC:SessionChat 2026-12-03 SEE-ALSO: the user's pick (a chat picker) is on src/share/shareInbox.ts.
 */
internal object GhostexShareIntake {
  /** A share that came while the app ran (OnNewIntent), until `take` reads it. */
  @Volatile private var pending: Intent? = null

  private const val FOLDER = "shared-in"

  fun isShare(intent: Intent?): Boolean =
    intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

  /** Keeps a share that came while the app ran; true when `intent` is one. */
  fun offer(intent: Intent?): Boolean {
    if (!isShare(intent)) return false
    pending = intent
    return true
  }

  /** The waiting share's items (the newest share, else the launch intent's), then forgets it. */
  fun take(context: Context, activity: Activity?): List<Map<String, String>> {
    val intent = pending ?: activity?.intent?.takeIf { isShare(it) } ?: return emptyList()
    pending = null
    if (activity?.intent === intent || isShare(activity?.intent)) {
      activity?.intent = Intent(Intent.ACTION_MAIN).setPackage(context.packageName)
    }
    return read(context, intent)
  }

  private fun read(context: Context, intent: Intent): List<Map<String, String>> {
    val items = mutableListOf<Map<String, String>>()
    intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }?.let {
      items.add(mapOf("kind" to "text", "text" to it))
    }
    val folder = File(File(context.cacheDir, FOLDER), System.currentTimeMillis().toString(36))
    for (uri in streams(intent)) {
      copy(context, uri, intent.type, folder)?.let { items.add(it) }
    }
    return items
  }

  @Suppress("DEPRECATION")
  private fun streams(intent: Intent): List<Uri> {
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      val list = if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
      }
      return list?.filterNotNull() ?: emptyList()
    }
    val one = if (Build.VERSION.SDK_INT >= 33) {
      intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    } else {
      intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
    }
    return listOfNotNull(one)
  }

  /** Copies one shared file into `folder`; null when it cannot be read (the item is left out). */
  private fun copy(context: Context, uri: Uri, sharedType: String?, folder: File): Map<String, String>? {
    val resolver = context.contentResolver
    val mimeType = resolver.getType(uri) ?: sharedType?.takeIf { !it.contains('*') } ?: "application/octet-stream"
    val name = safeName(displayName(context, uri) ?: fallbackName(mimeType))
    return try {
      folder.mkdirs()
      // Two shared files of one name (two "image.jpg") are kept apart as "image.jpg" and "image-2.jpg".
      val stem = name.substringBeforeLast('.', name)
      val extension = if (name.contains('.')) ".${name.substringAfterLast('.')}" else ""
      var target = File(folder, name)
      var count = 1
      while (target.exists()) {
        count += 1
        target = File(folder, "$stem-$count$extension")
      }
      val input = resolver.openInputStream(uri) ?: return null
      input.use { source -> target.outputStream().use { source.copyTo(it) } }
      mapOf("kind" to "file", "uri" to Uri.fromFile(target).toString(), "name" to target.name, "mimeType" to mimeType)
    } catch (_: Exception) {
      null
    }
  }

  private fun displayName(context: Context, uri: Uri): String? {
    if (uri.scheme == "file") return uri.lastPathSegment
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun fallbackName(mimeType: String): String {
    val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType)
    val stem = if (mimeType.startsWith("image/")) "picture" else "file"
    return if (extension.isNullOrEmpty()) stem else "$stem.$extension"
  }

  /** A file name with no folder in it. */
  private fun safeName(name: String): String {
    val last = name.substringAfterLast('/').substringAfterLast('\\').trim()
    return if (last.isEmpty() || last == "." || last == "..") "file" else last
  }
}
