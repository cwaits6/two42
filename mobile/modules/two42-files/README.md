# two42-files

Where the phone app keeps what Messages has opened: one folder,
`Application Support/messages` on an iPhone and `no_backup/messages` in the
app's files on Android, and nothing outside it. A local module, linked
into the app from `mobile/modules/` with no entry in `package.json`.

`expo-file-system` reads and writes under Application Support but cannot leave
a folder out of backups, which is why this exists.

- The folder is marked `isExcludedFromBackup`, so neither iCloud nor a computer
  backup copies it. A restored copy of an MLS store would be a second phone
  running the same state.
- Files are written with `completeUntilFirstUserAuthentication`: iOS Data
  Protection encrypts them, and they can be read after the first unlock, so a
  message can be opened while the phone is locked. There is no encryption layer
  of our own.
- A write replaces the file atomically.
- Every path is relative to the folder; one that names `..` is refused.
- Nothing here logs.

On Android (`android/`, Kotlin) the same eight calls keep the same promises
with what Android has:

- The folder is under `Context.noBackupFilesDir`, which Android leaves out of
  Auto Backup and out of a phone-to-phone transfer, whatever the app's backup
  rules say.
- It is in the app's credential-encrypted storage: Android's file-based
  encryption protects it, and it can be read after the first unlock.
- A write goes to a new file beside the old one, is flushed to disk, and is
  renamed over it.
- `attributes(path)` answers from where the folder really is:
  `excludedFromBackup` is true only under the no-backup folder, and
  `protection` is `credential-encrypted`.

`messagesFolder` is null where the module isn't built in, and Messages says it
isn't available on that phone.

`src/data/messages/files.ts` is the only caller. `attributes(path)` returns
the backup flag and the protection class, for checking on a device.
