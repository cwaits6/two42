# two42-mls

The phone app's encryption module: an Expo native module around
[OpenMLS](https://github.com/openmls/openmls) (RFC 9420). It is a local
module, linked into the app from `mobile/modules/` with no entry in
`package.json`. The design, the measurements and what the server can see are
in [`docs/design/MESSAGES-ENCRYPTION.md`](../../../docs/design/MESSAGES-ENCRYPTION.md).

No screen uses it yet. The only caller is the test-only route
`src/app/mls-check.tsx`, which the simulator flow `.maestro/mls.yaml` opens in
the CI demo build.

## Layout

| Path | What it is |
| --- | --- |
| `rust/` | The crate `two42-mls-core`: every OpenMLS call, behind one function that takes bytes and returns bytes |
| `ios/src/Two42MlsModule.swift`, `android/src/main/java/` | Pass one request to that function and its reply back; nothing else |
| `ios/Frameworks/`, `android/src/main/jniLibs/` | The crate, built ahead of time and committed |
| `src/Two42Mls.ts` | The typed API; frames each request and reads each reply |
| `src/secureState.ts` | Keeps a device's state in the keychain (iOS) or Keystore-encrypted storage (Android) |
| `src/scenarios.ts` | The checks and timings the test-only route runs on a device |

## API

All of it is in `index.ts`. `identity`, `groupId` and every message are bytes.

| Call | Does |
| --- | --- |
| `createDevice(identity)` | Makes this device's credential and signature key |
| `createKeyPackages(device, count)` | Key packages others add this device with; each works once |
| `createGroup(device, groupId)` | Starts a group with this device as its only member |
| `addMembers(device, groupId, keyPackages)` | Returns the `commit` for the group and the `welcome` for the added devices |
| `removeMembers(device, groupId, identities)` | Returns the `commit` |
| `joinFromWelcome(device, welcome)` | Joins the group and returns its id. A device removed from a group can join it again; one still in it cannot |
| `encrypt(device, groupId, plaintext)` | Returns the ciphertext to send |
| `processMessage(device, groupId, message)` | Opens a message or applies a commit, in delivery order |
| `groupMembers(device, groupId)` | The identities in the group, for choosing whom to remove |
| `exportState(device)`, `openDevice(state)`, `closeDevice(device)` | Carry a device across app restarts |
| `saveState(name, state)`, `loadState(name)`, `deleteState(name)` | Keep an exported state in secure storage |

A failed call throws `MlsError` with a `code` and nothing else. The exported
state holds private keys: keep it only through `saveState`, and never log it
or a message.

`addMembers` and `removeMembers` apply their commit to the sender's own group
at once. When messages are delivered through the server, a commit the server
refuses has to be dropped instead; that change belongs with the delivery work.

## Rebuilding the libraries

The app build never compiles Rust. After a change under `rust/`:

1. Run the crate's checks in `rust/`: `cargo fmt --check`,
   `cargo clippy --all-targets -- -D warnings`, `cargo test`, and `cargo audit`
   with the `--ignore` flags the `Mobile MLS binaries` workflow passes. Each
   of those advisories is in the lockfile but not in what the phone runs;
   `docs/design/MESSAGES-ENCRYPTION.md` says why.
2. Push. The `Mobile MLS binaries` workflow builds all five targets and
   uploads them as the `two42-mls-ios` and `two42-mls-android` artifacts.
3. Download each artifact into an empty folder of its own, since both carry
   a `checksums.txt` and `gh` refuses to write over a file:
   `gh run download <run> -n two42-mls-ios --dir <ios folder>` and
   `gh run download <run> -n two42-mls-android --dir <android folder>`.
   Replace `ios/Frameworks/` and `android/src/main/jniLibs/` with the copies
   in those folders, run `./write-checksums.sh` and commit the result.

`./build-ios.sh` (needs Xcode) and `./build-android.sh` (needs the Android NDK)
do the same build on a Mac, for trying a change before pushing. `rustup` is
the only other tool; `rust/rust-toolchain.toml` names the compiler and targets.

## Moving to a newer OpenMLS

The five `openmls*` crates are pinned to exact versions in `rust/Cargo.toml`
and every dependency in `rust/Cargo.lock`. To move: change the pins together,
run `cargo update`, read the release notes for storage changes (a device's
saved state is OpenMLS's own stored values; a release that changes their
layout needs its migration run when the state is opened), run the checks, and
rebuild the libraries as above.
