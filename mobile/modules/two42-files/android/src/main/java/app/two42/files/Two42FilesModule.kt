package app.two42.files

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream

internal class OutsideFolderException : CodedException("The path is outside the messages folder.")

// One folder, no_backup/messages in the app's own files, and nothing outside
// it. Android leaves the no-backup folder out of Auto Backup and out of a
// phone-to-phone transfer, and keeps it in credential-encrypted storage,
// readable after the phone's first unlock. Nothing here logs.
class Two42FilesModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val root: File
    get() = File(context.noBackupFilesDir, "messages")

  private fun inside(relative: String): File {
    val parts = relative.split("/").filter { it.isNotEmpty() }
    if (parts.any { it == ".." || it == "." }) throw OutsideFolderException()
    return parts.fold(root) { folder, part -> File(folder, part) }
  }

  // A rename or a new folder is only in its folder's entries on disk once that
  // folder is synced; until then a power loss can undo it.
  private fun sync(folder: File) {
    try {
      val fd = Os.open(folder.path, OsConstants.O_RDONLY, 0)
      try {
        Os.fsync(fd)
      } finally {
        Os.close(fd)
      }
    } catch (error: ErrnoException) {
      throw CodedException("The file could not be saved.")
    }
  }

  private fun prepare(folder: File) {
    if (folder.isDirectory) return
    val made = generateSequence(folder) { it.parentFile }.takeWhile { !it.exists() }.toList()
    if (!folder.mkdirs() && !folder.isDirectory) {
      throw CodedException("The messages folder could not be made.")
    }
    made.mapNotNull { it.parentFile }.forEach { sync(it) }
  }

  override fun definition() = ModuleDefinition {
    Name("Two42Files")

    Function("root") {
      root.path
    }

    AsyncFunction("prepare") { folder: String ->
      prepare(inside(folder))
    }

    AsyncFunction("read") { file: String ->
      val target = inside(file)
      if (target.isFile) target.readText(Charsets.UTF_8) else null
    }

    AsyncFunction("write") { file: String, text: String ->
      val target = inside(file)
      // An empty path is the folder itself, and its parent is outside it.
      if (target == root) throw OutsideFolderException()
      val folder = target.parentFile ?: throw OutsideFolderException()
      prepare(folder)
      // Atomic: the old file stays whole until the new one, written and
      // flushed to disk beside it, has replaced it.
      val fresh = File.createTempFile(target.name, ".tmp", folder)
      try {
        FileOutputStream(fresh).use { out ->
          out.write(text.toByteArray(Charsets.UTF_8))
          out.fd.sync()
        }
        if (!fresh.renameTo(target)) throw CodedException("The file could not be saved.")
        sync(folder)
      } finally {
        fresh.delete()
      }
    }

    AsyncFunction("remove") { path: String ->
      val target = inside(path)
      if (target.exists() && !target.deleteRecursively()) {
        throw CodedException("The path could not be removed.")
      }
    }

    AsyncFunction("exists") { path: String ->
      inside(path).exists()
    }

    AsyncFunction("list") { folder: String ->
      inside(folder).list()?.toList() ?: emptyList<String>()
    }

    // For checking on a device that the folder is where and how it should be.
    AsyncFunction("attributes") { path: String ->
      inside(path)
      val noBackup = context.noBackupFilesDir.canonicalPath
      mapOf(
        "excludedFromBackup" to root.canonicalPath.startsWith(noBackup + File.separator),
        "protection" to if (context.isDeviceProtectedStorage) "device-encrypted" else "credential-encrypted",
      )
    }
  }
}
