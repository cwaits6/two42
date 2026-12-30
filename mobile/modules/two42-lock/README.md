# two42-lock

Locks what the phone holds of a person's messages while they are signed out,
and opens it again when they sign back in and pass one prompt. A local module,
linked into the app from `mobile/modules/` with no entry in `package.json`.

| Call | What it does | Prompt |
| --- | --- | --- |
| `passcode()` | `set`, `none` or `unknown` | No |
| `lock(profileId, lockedAt, keys)` | Seals the person's two messages folders and the given keychain values | No |
| `state(profileId)` | `none`, `locked`, `keyGone` or `unknown`, and when it was locked | No |
| `open(profileId, reason)` | Opens the lock beside itself and returns the keychain values | One |
| `finish(profileId)` | Moves the opened files into place and deletes the lock | No |
| `tidy(profileId)` | Deletes what a call that was cut short left behind | No |
| `forget(profileId)` | Deletes the lock and its key | No |

## The key

- Each lock seals its files with a new random 256-bit key (AES-GCM). That key
  is never written as it is: it is wrapped (ECIES) with the public half of a
  P-256 key made in the phone's Secure Enclave. Wrapping needs only the public
  half, so locking asks for nothing.
- The private half never leaves the Secure Enclave, and using it needs Face ID,
  Touch ID or the passcode (`.userPresence`). It isn't tied to the faces or
  fingers enrolled now, so changing them loses nothing.
- It is kept as `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`: iOS deletes
  it when the passcode is removed, and a new passcode doesn't bring it back. It
  is in no backup and never moves to another phone.
- Nothing of it goes to two42.

## Files

`Application Support/messages/locks/<profileId>/`, inside the folder
`two42-files` keeps out of backups. `lock.json` holds the format's version, the
person's id, when it was locked and the wrapped key. `index` holds the sealed
file names, which are conversation ids, and the keychain values. The sealed
files are numbered. Every one is bound to the person, the time and its number,
so a changed date or a swapped file no longer opens.

## Nothing is lost when a call is cut short

- `lock` writes to `<profileId>.partial`, reads every sealed file back and
  opens it, and only then renames the folder into place. Before the rename the
  readable copy is the one that counts; after it, the lock is. The caller
  deletes the readable copy last.
- `open` writes to `<profileId>.open`. The caller saves the keys, and `finish`
  moves the files into place and deletes the lock last. Cut short, the lock is
  still whole and the person is asked once more.
- `keyGone` is answered only while iOS can say whether the key exists. Every
  other failure is `unknown`, which deletes nothing.

Nothing here logs. `nativeLock` is null in a build without the module, which
today includes Android, and Messages doesn't open without it.

`src/data/messages/lock.ts` is the only caller, and holds the rules: when to
lock, the 90 days, and what is deleted.
