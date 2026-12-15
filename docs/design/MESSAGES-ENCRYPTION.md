# Messages encryption

Messages are end-to-end encrypted from the first release, in the phone apps
only. A message is encrypted on the sender's phone and opened on each
recipient's phone; the server stores and delivers ciphertext and never holds
a key that opens it. The web app has no Messages.

The protocol is MLS ([RFC 9420](https://www.rfc-editor.org/rfc/rfc9420)),
through [OpenMLS](https://github.com/openmls/openmls) (MIT). This page records
what was built to prove it works inside the phone app, what it costs, and what
the rest of Messages has to be built around. The module is
[`mobile/modules/two42-mls`](../../mobile/modules/two42-mls/README.md).

Status: the module, its tests and its measurements exist. No screen, table or
server route uses it yet.

## What the server stores and can see

The server delivers messages in order and decides who may post to a
conversation, so it has to know some things. It never needs what a message
says.

| The server stores and can see | The server never sees |
| --- | --- |
| Who is in which conversation, down to each person's devices | The text of a message |
| Which device sent each message | Photos and other attachments |
| When each message was sent and delivered | Reactions |
| The size of each message | Mentions |
| Each person's read point in each conversation | Conversation names |
| Each device's public key packages | Any private key, and any device's saved state |

Three consequences for the design of the tables and routes:

- **Everything a person writes or picks travels inside the ciphertext.** A
  reaction, a mention, an edit, a conversation's name and a photo's key are
  message content, encrypted like text. The server cannot build a preview, a
  search index or a mention list, and a push notification can carry no text:
  the phone opens the message and writes the notification itself.
- **Membership changes are encrypted too.** The module sends commits (the MLS
  messages that add or remove a device) as ciphertext, so the server does not
  read them. It still knows the membership, because the app tells it in the
  same request that carries the commit; the server uses that to authorize and
  deliver, and the phones use the commit to agree on keys. The two must be
  written together.
- **Size and timing are visible.** OpenMLS can pad messages to hide their
  exact length; the module does not turn that on yet. Whether to pad, and to
  what size, is an open question below.

The module is not a tenant boundary. Which org a conversation belongs to, and
who may join it, stay with `org_id`, RLS and the rules in
[`docs/security/tenancy-model.md`](../security/tenancy-model.md).

## Ciphersuite

`MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519` (ciphersuite 1): X25519 for
key agreement, AES-128-GCM for messages, SHA-256, Ed25519 signatures. It is
the one suite RFC 9420 requires every implementation to support, and the
trial found no reason to change it. The module refuses a key package or a
welcome for any other suite.

Each device has a basic credential whose identity the app chooses. The
intended identity is the person's id and the device's id together, so two
phones of one person are two members of the group, each with its own keys.
MLS does not check that an identity is true: the server has to hand out key
packages only for devices it has authenticated, and the app has to show who
is in a conversation from the group itself.

## The module

One Rust crate, `two42-mls-core`, makes every OpenMLS call. It exposes a
single function, bytes in and bytes out, to Swift (a C function) and Kotlin
(JNI). The Swift and Kotlin modules only pass the bytes along, and a
TypeScript wrapper frames each request. The calls are the ones the app needs
and no others: create this device's credential and key packages, create a
group, add and remove members, join from a welcome, encrypt, open a message
or apply a commit, list a group's members, and export or reopen a device's
state.

No cryptography is written here. Every key, signature, encryption and check
is OpenMLS's, through its `openmls_rust_crypto` provider. Nothing in the
crate, the native modules or the wrapper logs, and a failure crosses to
JavaScript as a short code with no bytes of a key, message or state.

### Crypto provider

OpenMLS ships two: `openmls_rust_crypto` (the RustCrypto and dalek crates) and
`openmls_libcrux_crypto` (libcrux, formally verified primitives). The module
uses `openmls_rust_crypto`:

- It is the provider the OpenMLS user manual's examples use, and it is pure
  Rust, so the five targets build with nothing but `rustup` and a linker.
- The libcrux provider's crates are still pre-0.1 releases, and
  `libcrux-kem` 0.0.9, the version this crate's lockfile resolves, has two
  open advisories (RUSTSEC-2026-0330, RUSTSEC-2026-0331).

Neither provider was in scope of the OpenMLS audit (see below). Moving to
libcrux later changes one type in the crate and nothing in the app.

## Key storage

A device's private keys and its groups' state are one exported blob. The app
keeps it with `expo-secure-store`: in the iOS keychain, and on Android in
storage encrypted with a key held by the Android Keystore. It is never
written to a plain file or to AsyncStorage.

- **This device only.** Items are stored as
  `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: readable after the phone's first
  unlock, so a push can be opened while it is locked, and never copied by a
  backup or to a new phone. A restored copy would be a second phone running
  the same MLS state, which breaks the group for both. A new phone is a new
  device: it makes its own keys and is added to each conversation.
- **Small items.** The blob is split into items of 1,800 characters, and a
  manifest names the current set and every set still to be deleted, so a
  save that is cut short leaves the previous state readable and a later
  save or delete removes what it left.
- **Reinstall.** iOS keeps keychain items when an app is deleted, so a
  reinstall can find an old state; Android does not. The foundation has to
  decide whether a reinstall reuses it or starts a new device.

The blob is large for a keychain: about 59 KB for one member of a 50-member
group, which is 44 items. On a simulator build signed so that it has a
keychain, saving it took 72 ms and reading it back 33 ms, and it came back
byte for byte. (The simulator build CI uses is unsigned and has no keychain,
so the flow there reports this step as unavailable and checks the rest.) That is workable for the
trial, and the first thing the foundation should change: see "What the
foundation has to decide".

## Building the Rust library

Two ways were compared.

**(a) Build ahead of time, commit the result.** A workflow,
`.github/workflows/mobile-mls-binaries.yml`, builds the crate for
`aarch64-apple-ios`, `aarch64-apple-ios-sim`, `x86_64-apple-ios`,
`aarch64-linux-android` and `x86_64-linux-android` whenever the crate
changes. The iOS libraries are packed into an xcframework and the Android
ones are `.so` files; both are committed inside the module.

**(b) Compile Rust inside every build.** Each EAS build, each CI simulator
build and each developer's first build installs `rustup` and compiles the
crate.

Measured on an Apple M1 Max with Xcode 27.2 and Rust 1.100.1, from an empty
toolchain folder and an empty build folder:

| | (a) built ahead, committed | (b) compiled in every build |
| --- | --- | --- |
| Added to each app build | Nothing to compile; the linker reads a 4.8 MB library | 27 s to install the compiler and its targets, then 92 s to compile for an iPhone, or 85 s for the simulator on an Apple chip: about two minutes |
| Paid once per crate change | All five targets: about 90 s for each of the three iOS targets, and 53 s and 43 s for the two Android ones | Nothing |
| Added to the repository | 20.2 MB of libraries, about 8.1 MB as git stores them, per crate change | Nothing |
| Needs on the build machine | Nothing | `rustup`, network access to crates.io, and for Android the NDK's linker |

The two minutes of (b) are this Mac's. They were not measured on an EAS
builder or a GitHub runner: no EAS cloud build was spent on it, and the
simulator workflow is not this change's to edit. The binaries workflow prints
its own build time, compiler install included, in each run's summary, which is
the runner's figure for the same work.

**Recommended and implemented: (a).**

- Every app build stays as it is. EAS cloud builds get the libraries the way
  they get any source file: they are in the repository archive EAS uploads,
  inside the module folder that autolinking already reads. No build hook, no
  secret, no download, and no Rust on the build machine.
- The native fingerprint includes the module's `ios/` folder, so the saved
  simulator app is rebuilt exactly when a library changes and reused
  otherwise.
- A download at build time was ruled out. It needs a public host, which here
  would be a GitHub release, and publishing a release starts the TestFlight
  workflow; and CocoaPods does not run a local pod's download step.
- (b) would add its compile time to every cold build, put a compiler on the
  path of every release build, and need changes to the EAS profiles and the
  simulator workflow.

What (a) costs: the committed libraries add about 8 MB to the repository
each time the crate or OpenMLS changes, and a crate change needs a workflow
run before the app can use it. The workflow compares what it builds with the
committed checksums and reports a difference; that report becomes a failure
once two machines have been seen to build the same bytes. So far the
committed libraries were built on one Mac, where two builds a day apart came
out identical; no runner has built them yet.

Android: the crate cross-compiles for `arm64-v8a` and `x86_64`, and the
Kotlin module compiles in a generated Android project. Running the scenarios
on an emulator waits for the Android build.

## Measurements

### On an iPhone simulator, Release build

iPhone 17 simulator, iOS 27.2, on an Apple M1 Max, with the Release build
`npm run ios:check` makes. The test-only route ran every scenario three times
from a fresh install; each figure is the middle of the three runs, and inside
a run each time is the middle of five. The simulator runs at the Mac's speed,
so a phone will be slower; the sizes are exact.

A 50-member group, one device each:

| Step | Time | Size |
| --- | --- | --- |
| Add one member | 2.0 ms | commit 4,895 B, welcome 10,200 B |
| Another member applies that commit | 0.9 ms | |
| Remove one member | 2.2 ms | commit 4,609 B |
| Send a 200-byte message | 0.12 ms | 341 B, so 141 B more than the text |
| Open that message | 0.13 ms | |
| Build the whole group: 50 devices, their key packages, one commit, 49 joins | 167 ms | |

| Scenario | Result |
| --- | --- |
| Two devices exchange messages both ways; a message with one bit changed, or cut short, fails to open | Passed |
| A device that missed 20 commits and 200 messages opens them in order | Passed; 35 ms for the queue (33 to 73 ms across the runs) |
| A second device of the same person is added and joins as its own member | Passed; 1.8 ms for the commit, the first device applying it, and the join |
| A removed device cannot open a later message | Passed |
| A device exported, closed and reopened opens the next message | Passed |

The add time is from one later run that times the add alone. The three runs
above also counted making the new device's key package, and gave 2.7 ms.

The welcome carries the whole tree, so it grows with the group. The commits
are near their largest for this size: the other 49 members were added at once
and have not committed yet, so a commit carries a key for each of them. They
shrink as members commit.

For comparison, the crate's own measurement on the same Mac outside the
simulator (`cargo test --release --test measure -- --ignored --nocapture`):
add 1.7 ms, remove 1.4 ms, send 0.05 ms, the same sizes to within a few bytes.

### App size

Unsigned device Release builds of `main` and of this branch, each zipped as an
IPA (`Payload/`):

| | `main` | With the module | Increase |
| --- | --- | --- | --- |
| IPA | 20,014,097 B | 21,110,276 B | 1,096,179 B (1.05 MB, 5.5%) |
| App binary inside it | 21,169,456 B | 23,417,080 B | 2,247,624 B |

### Cold start

The same simulator, the Release app of `main` and of this branch: 20 cold
launches each, in two alternating rounds of 10, from `simctl launch` to the
system's first-frame signpost.

| | Median | Range |
| --- | --- | --- |
| `main` | 2,366 ms | 2,287 to 2,738 ms |
| With the module | 2,385 ms | 2,234 to 2,752 ms |

The 19 ms between the medians is well inside the spread of either (a standard
deviation of about 130 ms): no measurable increase. The library is linked
into the app and does nothing until its first call.

## OpenMLS

**Audit.** One independent audit: Security Research Labs, funded by the
Sovereign Tech Agency, report v1.2 dated 11 March 2026
([announcement](https://blog.openmls.tech/posts/2026-05-27-independent-audit/),
[report](https://blog.openmls.tech/SRL-OpenMLS_security_assurance_assessment.pdf)).
In scope: the `openmls`, `traits` and `basic_credential` crates. Not in scope:
the crypto and storage providers. Eight findings: one high (MAC verification
accepted truncated or empty tags), three medium, two low, two informational.
Six are marked mitigated, one informational finding (unbounded allocations)
is risk accepted, and one low finding is acknowledged and not fixed: a failed
storage write can leave a group's in-memory state ahead of what was stored.
That one matters here; see the first decision below.

**Release cadence.** Releases on crates.io: 0.6.0 in September 2024, 0.7.0 in
July 2025, 0.8.0 in February 2026, 0.9.0 in August 2026, 0.9.2 on 22 October
2026, and 0.10.0 release candidates on 23 November and 8 December 2026.
Security fixes shipped in 0.7.2 (February 2026), 0.9.0 (August), 0.8.2 and
0.9.1 (8 October) and 0.8.3 and 0.9.2 (22 October), each with an advisory
published the same day. The project is active, and it is pre-1.0: a minor release can change the API and
the stored format, so each move is deliberate work (the module README has the
steps).

**Security advisories.** Seven published for `openmls`
([list](https://github.com/openmls/openmls/security/advisories)), all fixed in
or before 0.9.2, the version pinned here:

| Advisory | Severity | Fixed in |
| --- | --- | --- |
| [GHSA-94v4-rg25-x625](https://github.com/openmls/openmls/security/advisories/GHSA-94v4-rg25-x625) removed leaves reappear after an external commit | medium | 0.9.2 |
| [GHSA-p276-g3f3-wwgh](https://github.com/openmls/openmls/security/advisories/GHSA-p276-g3f3-wwgh) rejected messages can advance the sender ratchet | low | 0.9.2 |
| [GHSA-gc79-23g3-8g52](https://github.com/openmls/openmls/security/advisories/GHSA-gc79-23g3-8g52) unbounded recursion decoding nested extensions | high | 0.9.1 |
| [GHSA-w62v-gv48-63rh](https://github.com/openmls/openmls/security/advisories/GHSA-w62v-gv48-63rh) quadratic duplicate detection before authentication | medium | 0.9.0 |
| [GHSA-rrmv-c79f-cf5r](https://github.com/openmls/openmls/security/advisories/GHSA-rrmv-c79f-cf5r) out-of-bounds panic while decoding | medium | 0.9.0 |
| [GHSA-8x3w-qj7j-gqhf](https://github.com/openmls/openmls/security/advisories/GHSA-8x3w-qj7j-gqhf) improper tag validation | high | 0.7.2 |
| [GHSA-qr9h-x63w-vqfm](https://github.com/openmls/openmls/security/advisories/GHSA-qr9h-x63w-vqfm) secret tree not persisted during processing | medium | 0.7.1 |

One open report is not yet an advisory:
[issue 2308](https://github.com/openmls/openmls/issues/2308), an unbounded
allocation in the external-commit builder. The module never builds an
external commit; re-read the issue before any feature does.

**Dependency advisories.** `cargo audit` on the committed lockfile reports
four, none in code a phone runs for this ciphersuite. The workflow ignores
exactly these four and fails on any other:

| Advisory | Crate | Why it does not apply |
| --- | --- | --- |
| [RUSTSEC-2026-0330](https://rustsec.org/advisories/RUSTSEC-2026-0330), [RUSTSEC-2026-0331](https://rustsec.org/advisories/RUSTSEC-2026-0331) | `libcrux-kem` 0.0.9 | In the lockfile only as an optional dependency of `hpke-rs`; `cargo tree` shows it is compiled for no target |
| [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620) | `curve25519-dalek` 4.1.3 | Only its AVX-512 backend, which in 4.1.3 exists only on x86-64 built with a nightly compiler. Phones are ARM and the library is built with a pinned stable compiler |
| [RUSTSEC-2026-0387](https://github.com/RustCrypto/crypto-bigint/pull/1365) | `crypto-bigint` 0.5.5 | Timing leaks in big-integer arithmetic used by the P-256 and P-384 suites. Ciphersuite 1 uses X25519 and Ed25519, which do not go through it |

`cargo audit` also warns that `proc-macro-error2` is unmaintained
([RUSTSEC-2026-0173](https://rustsec.org/advisories/RUSTSEC-2026-0173)); it runs
only while compiling and is not in the library.

The last two are compiled into the library even though this suite does not
reach them. They go away when `openmls_rust_crypto` moves to the patched
crates.

**Licences.** OpenMLS is MIT. The crates compiled into the library are MIT or
Apache-2.0, except the dalek crates and `subtle` (BSD-3-Clause) and `hpke-rs`
with its two companion crates (MPL-2.0). MPL-2.0 allows linking into the app
unchanged; the app's licence notices need to list these when Messages ships.

**Verdict.** OpenMLS meets every bar set for this trial: it builds for all
five targets, the four scenarios pass on the simulator, no published advisory
is open against the pinned version or reaches this ciphersuite through a
dependency, and the costs are small (1.05 MB of IPA, no measurable cold-start
change, single-digit milliseconds for a 50-member group). The alternative,
mls-rs, is not recommended: nothing found here calls for it, and it has no
independent audit. Two things are not proven and are carried forward: the
crypto and storage providers were outside the audit, and the scenarios have
not run on an Android emulator or on a phone.

## What the foundation has to decide

1. **Where the state lives.** One member's state for a 50-member group is
about 59 KB, and the module exports all of a device's groups as one blob that
is rewritten after every change. That does not scale to many conversations.
The likely shape is one random key in the keychain or Keystore and the state
in an encrypted database file, written per group. That needs a storage
provider for OpenMLS and an audited encryption library, not code of our own,
and it is also where the audit's storage finding is handled: a write that
fails must leave the group at the state last saved.
2. **A commit is only real once the server takes it.** The module applies an
   add or remove to the sender's group at once. With a server in the middle,
   two devices can commit at the same time and only one can win; the loser
   has to drop its commit and apply the winner's. The module needs the
   two-step form (stage, then merge or clear) when delivery is built, and the
   server needs one ordered log per conversation that accepts a commit only
   for the current epoch.
3. **Group size.** Add and remove cost grows with the number of devices, not
   people, and a commit is a few kilobytes at 50 devices. Decide the largest
   conversation and how many devices a person may have.
4. **Key packages.** Each device uploads a supply; each is used once. Decide
   how many, when to refill, their lifetime (OpenMLS's default is about three
   months), and whether to keep a last-resort package for a device that runs
   out.
5. **Removal.** Who commits when a member is removed from a group or leaves
   the church, and when a person removes a lost phone. Until that commit, the
   removed device can still open new messages.
6. **Padding.** Whether to pad messages so their exact length is hidden, and
   to what block size.
7. **History.** A device added today cannot open yesterday's messages; MLS
   gives it keys from the epoch it joins. Decide what a second phone shows on
   first sign-in.
8. **Moving to OpenMLS 0.10** when it is released, before Messages ships
   rather than after.
