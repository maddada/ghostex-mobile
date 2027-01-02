package expo.modules.ghostexnative

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

/**
 * Handing a file of the app's cache to the phone: the share sheet for a picture from a chat (the image viewer's
 * Share), Save to Photos (its Save), which puts the picture in the gallery's Pictures/Ghostex album, and Download,
 * which puts any file in Downloads.
 *
 * CDXC:SessionChat 2026-12-03 DECISION:
 * User picked "Two more buttons" for "Save or share a picture from a chat" (Q5926): Save to Photos and Share in the
 * image viewer's top bar. Saving writes through MediaStore, which needs no storage permission on Android 10 and
 * later; older Android would need the storage permission, so there Save says to use Share instead.
 */
internal object GhostexPhoneFiles {
  /** The gallery album saved pictures go in. */
  private const val ALBUM = "Ghostex"

  /**
   * Opens the share sheet for `contentUri` (expo-file-system's FileProvider address of a cache file), letting the
   * picked app read it. Android tells nothing back about the share, so this returns once the sheet is asked for.
   */
  fun share(activity: Activity, contentUri: String, mimeType: String) {
    val uri = Uri.parse(contentUri)
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mimeType
      putExtra(Intent.EXTRA_STREAM, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(send, null).apply {
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    activity.startActivity(chooser)
  }

  /** Whether [saveToDownloads] works here: Downloads takes files without a permission from Android 10 on. */
  fun canSaveToDownloads(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

  /**
   * Copies the file at `fileUri` (a `file://` address of the app's cache) into the phone's Downloads as `name`, and
   * answers its `content://` address. Android numbers a name that is there already. It shows only once it is whole.
   */
  fun saveToDownloads(context: Context, fileUri: String, name: String, mimeType: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw GhostexException(GhostexErrorCode.SAVE_UNSUPPORTED, "Saving to Downloads needs Android 10 or later.")
    }
    val path = Uri.parse(fileUri).path
      ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "Not a file on this phone: $fileUri")
    val source = File(path)
    if (!source.isFile) throw GhostexException(GhostexErrorCode.SAVE_FAILED, "The file is gone from the cache.")
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, name)
      put(MediaStore.Downloads.MIME_TYPE, mimeType)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "Downloads did not take the file.")
    try {
      resolver.openOutputStream(target)?.use { out -> source.inputStream().use { it.copyTo(out) } }
        ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "Downloads did not take the file.")
      resolver.update(target, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
    } catch (error: Exception) {
      resolver.delete(target, null, null)
      if (error is GhostexException) throw error
      throw GhostexException(GhostexErrorCode.SAVE_FAILED, error.message ?: "The file could not be saved.", error)
    }
    return target.toString()
  }

  /** Copies the picture at `fileUri` (a `file://` address of the app's cache) into Pictures/Ghostex. */
  fun saveImage(context: Context, fileUri: String, mimeType: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw GhostexException(
        GhostexErrorCode.SAVE_UNSUPPORTED,
        "Saving to Photos needs Android 10 or later. Use Share instead."
      )
    }
    val path = Uri.parse(fileUri).path
      ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "Not a file on this phone: $fileUri")
    val source = File(path)
    if (!source.isFile) throw GhostexException(GhostexErrorCode.SAVE_FAILED, "The picture is gone from the cache.")
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Images.Media.DISPLAY_NAME, source.name)
      put(MediaStore.Images.Media.MIME_TYPE, mimeType)
      put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$ALBUM")
      put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val target = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
      ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "The gallery did not take the picture.")
    try {
      resolver.openOutputStream(target)?.use { out -> source.inputStream().use { it.copyTo(out) } }
        ?: throw GhostexException(GhostexErrorCode.SAVE_FAILED, "The gallery did not take the picture.")
      resolver.update(target, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
    } catch (error: Exception) {
      // A half-written entry would show as a broken picture in the gallery.
      resolver.delete(target, null, null)
      if (error is GhostexException) throw error
      throw GhostexException(GhostexErrorCode.SAVE_FAILED, error.message ?: "The picture could not be saved.", error)
    }
  }
}
