# two42-mls

The phone app's encryption module: an Expo native module around
[OpenMLS](https://github.com/openmls/openmls) (RFC 9420). It is a local
module, linked into the app from `mobile/modules/` with no entry in
`package.json`. The design, the measurements and what the server can see are
in [`docs/design/MESSAGES-ENCRYPTION.md`](../../../docs/design/MESSAGES-ENCRYPTION.md).

The Messages screens use it through `src/data/messages/`. The test-only route
`src/app/mls-check.tsx`, which the simulator flow `.maestro/mls.yaml` opens in
the CI demo build, runs its checks on a device.

## Layout

| Path | What it is |
| --- | --- |
| `rust/` | The crate `two42-mls-core`: every OpenMLS call and the encrypted store a device's state is kept in, behind one function that takes bytes and returns bytes |
| `ios/src/Two42MlsModule.swift`, `android/src/main/java/` | Pass one request to that function and its reply back; nothing else |
| `ios/Frameworks/`, `android/src/main/jniLibs/` | The crate, built ahead of time and committed |
| `src/Two42Mls.ts` | The typed API; frames each request and reads each reply |
| `src/secureState.ts` | Keeps the key of a device's store in the keychain (iOS) or Keystore-encrypted storage (Android) |
| `src/scenarios.ts` | The checks and timings the test-only route runs on a device |

## API

All of it is in `index.ts`. `identity`, `groupId` and every message are bytes.

| Call | Does |
| --- | --- |
| `createStoreKey()` | A random 32-byte key for a new store |
| `createDevice(identity, store?)` | Makes this device's credential and signature key. With `store` (`{ path, key }`) its state is the encrypted file at `path`, an absolute path or a `file://` URI of one; without, it lives in memory until it is closed |
| `openDevice(store)`, `closeDevice(device)` | Carry a device across app restarts |
| `devicePublicKey(device)` | The public half of the device's signature key, for the server's row of the device |
| `createKeyPackages(device, count)` | Key packages others add this device with; each works once |
| `createGroup(device, groupId)` | Starts a group with this device as its only member |
| `addMembers(device, groupId, keyPackages)` | Stages an add. Returns the `commit` for the group and the `welcome` for the added devices |
| `removeMembers(device, groupId, identities)` | Stages a removal. Returns the `commit` |
| `mergePendingCommit(device, groupId, commit)` | Applies the staged commit, after the server stored it. Returns the new epoch |
| `clearPendingCommit(device, groupId, commit)` | Drops the staged commit, after the server refused it |
| `joinFromWelcome(device, welcome)` | Joins the group and returns its id. A device removed from a group can join it again; one still in it cannot |
| `encrypt(device, groupId, plaintext)` | Returns the ciphertext to send |
| `processMessage(device, groupId, message)` | Opens a message or applies a commit, in delivery order |
| `forgetOpened(device, groupId)` | Drops the text the group's opened messages are kept as, once the app has saved it |
| `keyPackageIdentity(keyPackage)` | The identity in a key package's credential, once its signature checks out |
| `groupMembers(device, groupId)` | The identities in the group, for choosing whom to remove |
| `saveState(name, bytes)`, `loadState(name)`, `deleteState(name)` | Keep a store's key in secure storage |
| `backupSeal(key, plaintext)` | Seals a backup of the opened messages under the person's Messages key: Argon2id with a new salt, then AES-256-GCM. The stretched key never leaves the library |
| `backupOpen(key, sealed)` | Opens it again; `wrong_key` for a wrong key or a changed backup, with nothing to tell them apart |

A failed call throws `MlsError` with a `code` and nothing else. Never log a
store's key or a message.

### Where a device's state is kept

A device's private keys and its groups are rows in one SQLCipher database
file, written by OpenMLS's own SQLite storage provider. The file is encrypted
with a random key from `createStoreKey`, and the key is kept only through
`saveState`. Each call runs in one transaction: when it returns, what it
changed is on disk, and when it throws, nothing was changed, in the file or
in memory. A send or an opened message writes the rows of its own
conversation and no other's.

- Put the file where the phone never clears it on its own (never the cache
  folder) and where it can be read after the first unlock, so a push can be
  opened while the phone is locked.
- One file is one device, open once: `createDevice` on a file that holds a
  device throws `store_exists`, and opening a file that is already open
  throws `store_in_use`, under another spelling of its path or a hard link to
  it too. A file with a second hard link does not open (`invalid_state`): a
  journal left by a crash is found only under the name it was opened by.
  A code reload in the development build starts the JavaScript again while
  the last run's device still holds its store. There, Messages wraps the
  module in `reopenAfterReload` (`src/devReload.ts`), which closes the handle
  the last run left and opens the store once more. The release build never
  reloads code in place and calls the module directly.
- A path whose last part is a symbolic link does not open or create
  (`invalid_state`), dangling or not. The link is never followed: SQLite
  would keep the journal beside the file the link names, in a folder other
  than the one the path is in.
- `openDevice` throws `invalid_state` for a missing or damaged file and for a
  wrong key, with nothing to tell them apart.
- `storage` means the store could not be read or written; the same call can
  be made again.
- A message opens once. `processMessage` uses up the message's key and, in
  the same transaction, keeps what the message opened to in the store. The
  same bytes return it again, after a restart too, until `forgetOpened` for
  the group; from then on they throw `invalid_message`. Call `forgetOpened`
  only after the app has saved the text where it keeps it, so an app that
  stops in between loses nothing. A commit applies once, and what it came to
  (its kind and the epoch after it) is kept the same way, so a commit applied
  just before a stop still moves the app's epoch when it is read again.

### Stage, then merge or clear

`addMembers` and `removeMembers` change nothing in the sender's group. They
stage a commit and return it for the server:

- The server stored it: `mergePendingCommit` with that commit.
- The server refused it, because another device's commit was stored for that
  epoch first: `clearPendingCommit` with that commit, then `processMessage`
  with the commit that won, and stage the change again if it is still wanted.
  `processMessage` with another device's commit also drops the staged one, so
  the two can come in either order.
- The app stopped before it heard: the staged commit is still there after
  `openDevice`. Fetch what the server stored. If the staged commit is in it,
  `processMessage` merges it and returns `own` with the new epoch; if another
  device's commit is, that drops it.

Clear only a commit the server is known to have refused. A device that clears
a commit the server stored has thrown away the keys of the next epoch and has
to be added to the group again. While a commit is staged, `addMembers`,
`removeMembers` and `encrypt` throw `pending_commit`.

Both calls name the commit the server answered for, and settle only that one.
An answer can come after its commit was already settled, by the commit that
won or by its own copy from the server, and after another was staged; then
`mergePendingCommit` throws `no_pending_commit` and `clearPendingCommit` does
nothing. `clearPendingCommit` with `null` drops whichever commit is staged,
for one whose bytes are gone with the app that staged it.

A cleared commit leaves the group as it was: the same members, epoch and
secrets, and nothing staged. One thing is not put back, on purpose. The commit
was encrypted, so the key that encrypted it is used up in the device's own
message keys for that epoch; the next commit or message uses the next key.
Putting it back would encrypt two different commits with one key.

## Rebuilding the libraries

The app build never compiles Rust. The committed libraries are the ones the
`Mobile MLS binaries` workflow builds, and it checks that they still are (see
"How the libraries are built and checked"). After a change under `rust/`, or
to a build script:

1. Run the crate's checks in `rust/`: `cargo fmt --check`,
   `cargo clippy --all-targets -- -D warnings`, `cargo test` (with the interop
   vectors, below), `cargo deny check`, and `cargo audit` with the `--ignore`
   flags the `Mobile MLS binaries` workflow passes. Each of those advisories
   is in the lockfile but not in what the phone runs;
   `docs/design/MESSAGES-ENCRYPTION.md` says why. A change to the crate's
   dependencies also needs `node mobile/scripts/licenses/rust.js`, run from
   the repository root, which
   rewrites `rust/licenses.json`, the app's notices for the crates; CI fails
   while it is stale.
2. Push. The workflow builds the libraries the change can affect and uploads
   them as the `two42-mls-ios` and `two42-mls-android` artifacts. When they
   differ from the committed ones, "MLS library for iOS" or "MLS library for
   Android" then fails; the artifacts are there all the same.
3. Download each artifact into an empty folder of its own, since both carry
   a `checksums.txt` and `gh` refuses to write over a file:
   `gh run download <run> -n two42-mls-ios --dir <ios folder>` and
   `gh run download <run> -n two42-mls-android --dir <android folder>`.
   Replace `ios/Frameworks/` and `android/src/main/jniLibs/` with the copies
   in those folders, run `./write-checksums.sh` and commit the result. A job
   that did not run has no artifact, and its platform's files stay as they
   are. The next run builds the same bytes and passes.

On a pull request that Renovate opened, GitHub does two of these and the
release bot commits the result to the pull request's branch: the license list
from step 1, when it is stale, and step 3, when the pull request changes
`rust/` and both the iOS and the Android library of its head were built. The
library commit holds both platforms' files and a `checksums.txt` written from
them. A head whose rebuilt library is not committed yet fails the library
checks, and the bot's commit starts them again. If a build itself failed or
did not run, there is no library commit and the pull request stays red: do
steps 2 and 3 by hand. A person merges every one of
these pull requests. On a pull request a person opened, all three steps are
by hand. The rule for when the library is committed is
`mobile/scripts/library-stale.sh`.

### How the libraries are built and checked

Two builds of the same source give the same bytes, in any folder, because
everything else that reaches the files is fixed:

| What | Where it is fixed |
| --- | --- |
| The Rust compiler | `rust/rust-toolchain.toml` |
| The crate's dependencies | `rust/Cargo.lock` |
| The Android NDK | `ndk_version` in `build-android.sh`, which stops when that version is not installed |
| Xcode | `xcode_build` in `build-ios.sh`, which stops in CI on any other build and warns elsewhere |
| The folders of the machine | the path flags in both scripts; for OpenSSL, the compiler wrapper `build-android.sh` writes |
| The order of OpenMLS's SQL migrations | the `rustc` wrapper `build-android.sh` writes; a Mac already lists them by name |
| OpenSSL's build date | `SOURCE_DATE_EPOCH` in `build-android.sh` |
| The order of the libraries in `Info.plist` | `build-ios.sh` sorts them |

After each build the workflow runs `./compare-checksums.sh ios` or
`./compare-checksums.sh android`. It fails when any file under
`ios/Frameworks/` or `android/src/main/jniLibs/` is changed, missing or extra
next to the committed ones, or when `checksums.txt` is, and prints the hashes
of each file that differs. The jobs run for a pull request that changes the
crate, a build or checksum script, `checksums.txt`, the workflow, or a built
file itself. "MLS library for Android" is a required check; "MLS library for
iOS" is not, but fix one that ran and failed before merging.

To move the NDK or Xcode, change its version: `ndk_version` in
`build-android.sh`; or `xcode_name` and `xcode_build` in `build-ios.sh`
together with `runs-on` and `DEVELOPER_DIR` of the workflow's iOS job. Then
push and commit the rebuilt files, as in steps 2 and 3, in the same pull
request.

### Interop vectors, fuzzing and dependency checks

The "MLS crate tests" job runs these besides the scenarios; each fails the job.

- **RFC 9420 interop vectors** (`rust/src/interop_vectors.rs`). The files are
  downloaded, not committed: `./fetch-test-vectors.sh <folder>` fetches them
  from the pinned commit and checks their hashes, then
  `MLS_TEST_VECTORS=<folder> cargo test` runs them. Without the variable the
  tests print that they were skipped, except under `CI`, where they fail.
- **Fuzzing** (`rust/fuzz/`), at the C function Swift calls and Kotlin's JNI
  entry point hands its bytes to. It needs `cargo install cargo-fuzz` and the
  nightly compiler `rust/fuzz/rust-toolchain.toml` names (rustup installs it):
  `cd rust/fuzz && cargo fuzz run process_message -- -max_total_time=60`.
  Give `cargo fuzz run` a scratch folder before `corpus/<target>` to keep new
  inputs out of the committed corpus; a crash is saved under
  `rust/fuzz/artifacts/`. `rust/tests/boundary.rs` replays the corpus and a
  fixed sweep through the same targets in every `cargo test`, on the stable
  compiler.
- **`cargo deny check`** (`rust/deny.toml`): advisories, licenses, banned
  versions and sources, for what the library is built from on the five phone
  targets. A license outside its list fails; add one only once it is known to
  fit two42's AGPL-3.0 and its app store permission.

`./build-ios.sh` and `./build-android.sh` do the same build on a Mac, for trying
a change before pushing. They need `rustup`, and the Xcode or Android NDK each
script names. A Mac's Android library is not expected to match the committed
one: the NDK for Mac and the NDK for Linux hold different builds of the
compiler, and each writes its own name into the file. Commit the workflow's.
The crate compiles SQLCipher, which is C: for iOS with Xcode's compiler
against the system's CommonCrypto, and for Android with the NDK's compiler
against OpenSSL, which is built from source in the same step and needs `perl`
and `make`. `cargo test` on a Linux machine builds that OpenSSL too.

## Moving to a newer OpenMLS

The five `openmls*` crates are pinned to exact versions in `rust/Cargo.toml`
and every dependency in `rust/Cargo.lock`. To move: change the pins together,
`openmls_sqlite_storage` and the `rusqlite` line it needs included, run
`cargo update`, and read the release notes for storage changes. A device's
store is OpenMLS's own tables, and the storage provider's migrations run
every time a store is opened, so a release that changes the tables brings its
own migration; check that a store written by the old version still opens
(copy one from a simulator before moving) and that the values inside the rows
still read. Then run the checks and rebuild the libraries as above.
