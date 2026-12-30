# two42-files

Where the phone app keeps what Messages has opened: one folder,
`Application Support/messages`, and nothing outside it. A local module, linked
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

iPhone only. `messagesFolder` is null elsewhere, and Messages says it isn't
available on that phone.

`src/data/messages/files.ts` is the only caller. `two42-lock` reads and writes the
same folders itself, to seal a signed-out person's files under `locks/`. `attributes(path)` returns
the backup flag and the protection class, for checking on a device.
