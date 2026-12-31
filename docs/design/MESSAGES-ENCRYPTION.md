# Messages encryption

Messages are end-to-end encrypted with OpenMLS from the first release, in the phone apps
only. A message is encrypted on the sender's phone and opened on each
recipient's phone; the server stores and delivers ciphertext and never holds
a key that opens it. The web app has no Messages.

The protocol is MLS ([RFC 9420](https://www.rfc-editor.org/rfc/rfc9420)),
through [OpenMLS](https://github.com/openmls/openmls) (MIT). This page records
what was built to prove it works inside the phone app, what it costs, and what
the rest of Messages has to be built around. The module is
[`mobile/modules/two42-mls`](../../mobile/modules/two42-mls/README.md).

Status: the module, its tests and its measurements exist, and so do the tables
and functions that store and deliver ciphertext
(`supabase/migrations/20261231000000_encrypted_messages.sql`). The iPhone
app's Messages screens use both, through `mobile/src/data/messages/`. A new
message is pushed to the other readers' iPhones, and the phone writes what the
push shows ("Pushes" below).

## What the server stores and can see

The server delivers messages in order and decides who may post to a
conversation, so it has to know some things. It never needs what a message
says.

| The server stores and can see | The server never sees |
| --- | --- |
| Who is in which conversation, down to each person's devices | The text of a message |
| Which device sent each row, and so which person | Photos and other attachments |
| When each row was sent | Reactions |
| The size of each row and of each photo file | Mentions |
| Whether a row is a message, a commit, a welcome or a proposal, and which device a welcome is for | Conversation names |
| Each person's read point in each conversation, as a sequence number, and whether they muted it | What kind of message a row is: text, a photo, a mention, a reaction, an edit, a delete, Seen or Typing… all look the same, but for the notify mark |
| Whether the sender's phone marked a row worth a notification (`mls_messages.notify`): set on a new text, photo or mention, never on an edit, a delete, a reaction, Seen or Typing… It says only that the row is worth a notification, never its text, who wrote it in the chat or whom it mentions; the server already knew which device sent it | |
| Each device's public credential key and public key packages, and who claimed each package for which conversation | Any private key, and any device's saved state |
| When a phone was signed out by hand, whether a phone's sign-in still exists, and which sign-in a phone's notifications belong to | The key that locks a signed-out person's messages, or anything that helps open them |
| Who blocked whom | |
| Membership changes waiting for a commit | |
| **A message someone reported**: the readable copy their phone sent, with their note, up to five earlier messages of the same conversation and the message's photos | |
| Which messages a church admin removed, who removed each and when | |

The left column, table by table:

| Table | Holds |
| --- | --- |
| `conversations` | kind, the group, team or event it belongs to, the pair of ids of a direct message, who started it, the current epoch and the newest sequence number. No name. |
| `conversation_members` | who is in a direct message or chat, who added them, when they joined and left, their read point and mute |
| `event_chat_people` | who the phones were last told is in an event's chat, and the last row stored before each came into it; a client reads only its own, through `event_chats()` |
| `devices` | person, a device id the phone chose, the MLS credential's public key, first and last seen, and `signed_out_at`: when the person signed out by hand on it, empty while it is in use |
| `push_devices` | the phone's push token and switches, and `session_id`: which sign-in registered it |
| `key_packages` | device, the public key package, when it was uploaded, and when, by whom and for which conversation it was claimed |
| `mls_messages` | conversation, sequence number, sender device, content type, epoch, ciphertext, the recipient device of a welcome, when it was stored, and the notify mark |
| `mls_message_senders` | who sent each message, kept when the device is removed and deleted with their account, so a person can't report their own message; no client reads it |
| `conversation_pending_changes` | conversation, add or remove, the person and device it is about |
| `removed_device_sends` | for a minute after a device is removed: its owner, how many rows it stored in its last minute, and when it was removed |
| `blocked_people` | who blocked whom, and when |
| `reported_messages` | the row reported, who reported it, who sent it, **the reporter's readable copy of the text**, how many photos the message has, their note, and how the report was closed |
| `reported_message_context` | for a report, up to five earlier rows of the same conversation: which row, who sent it, **the reporter's readable copy of its text**, and whether it had a photo |
| `message_removals` | the row a church admin removed, who removed it and when |
| `storage_cleanup_pending` | the keys of photo files waiting to be removed |
| Storage, `message-photos` | one encrypted file per photo, at `<org_id>/messages/<conversation_id>/<file>`, with who uploaded it and when |
| Storage, `report-photos` | **a readable JPEG copy of each photo of a reported message**, at `<org_id>/reports/<report_id>/<n>.jpg`, with who uploaded it and when |

A report is the one place the server holds what a message said or showed:
`reported_messages.reported_text`, `reported_message_context.body` and the
files in `report-photos`. They are there because someone in the conversation
chose to send them: their phone opens the reported message, up to five earlier
ones and the message's photos, and sends the copies with the report, for
church admins and, in a group chat, that group's leaders. An earlier message's
photo is not copied, only noted. The server cannot check any copy against the
ciphertext, so a report is one person's account of a conversation, not proof
of it. The earlier-message copies and the photos are deleted with the
reporter's account and with the conversation. A report from an event's chat is
the exception: it and its copies stay when the event is deleted.

A church admin can remove a reported message. The server cannot change or open
the row, so a removal is a row in `message_removals`, written only for a
church admin, that each phone reads when it reads the conversation: the phone
then hides the message and shows that the church removed it. The ciphertext
row stays where it is, so the order of the conversation and its epochs are
untouched. A phone never hides a message because another phone said a church
admin removed it.

Nothing else on the server holds content: not a log line, not the realtime
broadcast, which carries a conversation id and a sequence number, and not a
push, which carries the conversation id, the sequence number and the
ciphertext.
`supabase/tests/messages_delivery_suite.sql` pins the exact column list of
each table, so a new column fails until someone has decided the server may see
what it holds.

Three consequences for the design of the tables and routes:

- **Everything a person writes or picks travels inside the ciphertext.** A
  reaction, a mention, an edit, a conversation's name and a photo's key are
  message content, encrypted like text. The server cannot build a preview, a
  search index or a mention list, and a push notification can carry no text:
  the phone opens the message and writes the notification itself.
- **Membership changes are encrypted too.** The module sends commits (the MLS
  messages that add or remove a device) as ciphertext, so the server does not
  read them. It still knows the membership, because membership is written on
  the server first: in a group or team by their own tables, in a chat by the
  functions that start it and add to it. The server uses that to authorize and
  deliver, and queues each change for a device to commit; the phones use the
  commit to agree on keys. Access follows server membership at once and never
  waits for the commit.
- **Size and timing are visible.** OpenMLS can pad messages to hide their
  exact length; the module does not turn that on yet. Whether to pad, and to
  what size, is an open question below.

The module is not a tenant boundary. Which org a conversation belongs to, and
who may join it, stay with `org_id`, RLS and the rules in
[`docs/security/tenancy-model.md`](../security/tenancy-model.md).

## Threat model

What two42 claims is that Messages are end-to-end encrypted with OpenMLS. This
section says what that protects against and what it does not. Neither two42
nor this module has had a paid or independent security review; "How this is
checked" lists what is checked instead.

### What the server sees

The tables above. Besides what they hold, the server sees the shape of the
traffic: when each phone sends and fetches, how large each row and photo file
is (nothing is padded yet, "What is still open"), who is in each conversation
and on which devices, each device's public credential key and key packages,
and each phone's push token. Someone who only reads the server's database or
its traffic learns who talks to whom, when and how much, but not what was said,
except in a stored report ("A break-in at the server" covers what an attacker
who also changes what the server sends can do).

### A lost or stolen phone

- **Locked, not yet unlocked since it started.** The store's key is a
  keychain item (Android: Keystore-encrypted storage) readable only after
  the phone's first unlock, so the store file is ciphertext to anyone who
  copies it. The messages the app saved are in its own files, under the
  phone's own file protection.
- **Unlocked, or locked after its first unlock.** Whoever holds the phone
  and can get past its lock can open the app and read what it shows, like
  any other app on the phone. Messages adds no lock of its own. After the
  first unlock the store's key is readable by the app even while the phone is
  locked, so a push can be opened; an attacker who can run code on the phone
  can read it too.
- **Signed out.** The messages are locked with a key only the phone's Secure
  Enclave can use, after Face ID, Touch ID or the passcode. "Signed out" below
  says what is within reach and when.
- **What the person does.** Signing out on the phone locks what it holds, and
  the server drops the device 90 days later. Choosing to delete the messages
  while signing out, or signing out on a phone with no passcode, deletes them and
  removes the device at once. Deleting the account removes every one of its
  devices. No screen yet
  removes a lost phone from another phone; until one does, a lost phone that
  is still signed in keeps receiving. Once the server drops a device, the
  remaining members commit its removal: from the next epoch it cannot open
  new messages. What it already held stays readable on it.
- **After a compromise.** If someone copied a device's keys, the next commit
  that replaces that device's own leaf key moves the group to new keys they
  cannot derive (MLS's post-compromise security), as long as they cannot also
  read the device's new private keys, for example because the device itself is
  still compromised. Receiving that commit does not give them those keys: the
  new path secrets are encrypted to the rest of the tree, not to the old leaf.
  A commit that leaves that leaf as it was gives no recovery.

### A break-in at the server

Someone with full control of the database, the API or the edge functions
gets the left-hand column above. Reading it gives them no message, photo, name
or reaction beyond what stored reports hold; what they can do by changing what
the server sends is below, and adding a device or swapping a key package lets
them read the messages sent after it. They can:

- **Withhold, delay, drop or reorder rows.** Each phone rejects a row it
  cannot authenticate or that is out of its epoch, so a tampered row fails to
  open; a dropped one is simply missing. MLS does not detect a message that
  was never delivered.
- **Add a device of their own to a conversation.** The server writes
  membership, and the server is who tells a phone to commit an add, so this
  is the known gap: a phone does not yet check a commit against who should
  be in the conversation ("Checking a commit" in "What is still open"). Every
  member's phone would show the added person in the conversation's details,
  under the identity in that device's credential.
- **Swap a key package.** A key package is signed by the device that made it,
  and `KEY_PACKAGE_IDENTITY` checks that signature and returns the identity
  in it; the app drops a package whose identity names any person or device
  but the one it was claimed for. What binds that identity to a person is
  the server's `devices` row: a credential is a bare public key with an
  identity string, with no certificate a phone can check on its own. A
  server that lies about both the row and the package is not caught: there is
  no way yet for two people to compare their keys (safety codes are designed,
  not built).
- **Read reports.** A report is a readable copy the reporter chose to send;
  a break-in reads every stored report.
- **Take the backups** (below), and try keys against them offline.

### A malicious member

A member reads everything sent to the conversations they are in, while they
are in them, and can copy or photograph it; encryption does not change
that. They can report a message, which sends a readable copy of it and of up
to five earlier messages to church admins (and, in a group chat, its
leaders). They cannot read anything sent before their device joined, since
a joining device gets only the current epoch's secrets. A bad or malformed
commit, proposal or message from them fails OpenMLS's validation on every
other phone and changes nothing. Once removed, they cannot open anything
sent after the removal's commit. A member who sends a great many rows is
held back by the server's send rate limit, not by the encryption.

### The Messages backup

Approved design, being built in T42-486; the pull request that builds it
updates this section if the build differs.

- **What is stored.** One ciphertext blob per person, encrypted on the phone
  with a key derived by Argon2id from the person's Messages key, and updated
  as messages arrive. Photos are in it only as their encrypted keys. When the
  person uses passkeys, a copy of the Messages key is stored beside it for each
  one, sealed with that passkey's secret. The server cannot open any of them.
- **Where the Messages key lives.** On the phone, sealed for each passkey, and
  where the person puts it: a note in a password app, a place they pick in the
  share sheet, or on paper. It is never sent to two42 in a form two42 can open,
  and never logged. Anyone who has the key and can sign in to the account can
  read the person's history, which is the warning beside **Share**.
- **The passkey's secret.** It comes from the password app that holds the
  passkey, after Face ID, Touch ID or the passcode, and stays in the phone's
  memory for one sealing or opening. Signing in asks for it too, so one Face ID
  signs the person in and restores their messages; it is then used once, or
  forgotten within five minutes. It is never stored, sent or logged. The
  password app, and its company if it can open its customers' vaults, holds
  what opens the backup, as it does for any passkey; it still needs the
  person's two42 session to fetch the sealed key and the backup. Someone who
  can open the person's password app can sign in as them in most cases anyway.
- **Script running on `app.two42.io`** is a limit of this design. The passkey
  belongs to that host, so any page there, including one changed by an attacker
  or by whoever runs the web app, can ask the browser for the same passkey with
  the same public salt. One Face ID gives that page the secret, and with the
  person's session it can then fetch the sealed key and the backup and open
  both. Nothing in the passkey tells the app's request from a page's. So the
  web app never requests PRF with the backup salt, and signing in with a
  passkey there asks for no PRF output at all: a change that does either is
  refused in review. The rule keeps two42's own code honest and is no defence
  against a page an attacker controls. What two42 can truthfully say is that it
  holds nothing that opens the backup, and that the app never sends it the
  secret or the readable key.
- **A stolen session** can read the sealed key and the backup and opens
  neither. It can replace or delete both. It can also add a passkey of its own
  to the account, since Supabase Auth documents no second check when one is
  added. That passkey gives a different secret, so it opens nothing already
  stored, but it signs them back in after the session ends. The person is
  emailed each time a passkey is added, sees every one in Settings and can
  delete it there, and is offered to delete them all after a password change or
  reset.
- **A server that lies** can hand back another person's sealed key, or one from
  another backup. The phone checks the person and the `key_id` inside it and
  refuses it. It can also claim that a registered passkey exists to stop one
  being made; the person then gets the key instead.
- **An old backup handed back whole.** A server, or a database restored from an
  earlier copy, can return an entire older row: its `key_id`, sealed key and
  backup all match each other, so a new phone opens it and cannot tell that
  newer messages are missing. A phone with backup on finds a `key_id` that
  isn't its own and turns its backup off; an older copy under the same `key_id`
  it does not notice, and its next upload writes the current one back.
- **Guessing.** The key is 24 characters. Its strength comes from being
  random: drawn uniformly from a 32-character alphabet, 24 characters are 120
  bits, beyond any offline search, so the Argon2id cost matters only as a
  margin. The build must make it that random. Online, five wrong tries in an
  hour pauses restoring for an hour; that pause only counts if the server
  enforces it, since a phone could skip its own count. Someone who took the
  blob in a server break-in faces the offline search alone.
  The passkey's secret is 256 random bits, so the sealed key gives an offline
  search nothing easier than the key itself.
- **A lost key.** Nobody, including the church and two42, can recover it. A
  person who has their passkey, or a phone with backup on, can still see the
  key in Settings. A new key in Settings replaces the backup and the old key
  stops opening it.
- **The phone itself** keeps the backup's key only as long as it needs it to
  write the backup; a stolen unlocked phone is the same case as above.

### Pushes and logs

A push carries the conversation id, the sequence number and the ciphertext,
and reads "New message" until the phone opens it ("Pushes"). Nothing in the
module, the Swift and Kotlin modules or the notification extension logs; the
app's log lines (`mobile/src/log.ts`) and the edge function's carry ids,
counts and short codes only ([`docs/security/logging.md`](../security/logging.md)).

### How this is checked

There is no paid audit. These run instead, all in the **MLS crate tests**
job, which fails on any of them:

- **RFC 9420 interop vectors** from
  [mlswg/mls-implementations](https://github.com/mlswg/mls-implementations),
  pinned to one commit and checked by SHA-256 (`rust/fetch-test-vectors.sh`;
  the files are not committed, since that repository has no license). They
  run on the module's own store, OpenMLS's SQLite provider over SQLCipher:
  every passive-client vector in ciphersuite 1 (8 welcome, 13 commit-handling
  and 1 random) joins from its welcome, applies every proposal and commit and
  matches each epoch authenticator; every one of the 300 `messages.json`
  vectors decodes and encodes back to the same bytes, and its key package goes
  through `KEY_PACKAGE_IDENTITY` and is refused as invalid, never with a
  panic; and the `welcome.json` key package opens its welcome's group secrets.
  The vectors' trees hold leaves whose lifetimes have run out since they were
  made, so the test joins with OpenMLS's `skip_lifetime_validation()`, which
  RFC 9420 allows for a tree; a device does not skip it. The protocol's other
  vectors (key schedule, tree math, secret tree and so on) test OpenMLS's
  internals, which this crate cannot reach; OpenMLS runs them itself.
- **Fuzzing** at the boundary Swift and Kotlin call, `two42_mls_call`
  (`rust/fuzz/`): the request framing, every operation on any bytes, and
  changed copies of a real message, commit, welcome and key package opened by
  a real device, a minute each on every run. `rust/tests/boundary.rs` replays
  the corpus and a fixed sweep of the same inputs in every `cargo test`, and
  checks that every reply is framed, every failure is a known code, and
  nothing panics.
- **cargo audit** on the whole lockfile and **cargo deny** on what the phone
  library is built from: a new advisory, a license outside
  `rust/deny.toml`'s list, or a crate from anywhere but crates.io fails the
  job.
- **A review pass** of the module, key storage, the backup design, pushes and
  logs, recorded in the pull request that added this section.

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
and no others: create this device's credential and key packages, read the
credential's public key for the server's row of the device, create a
group, stage an add or a removal and then merge or clear it, join from a
welcome, encrypt, open a message or apply a commit, forget the text of
messages the app has saved, read the identity in a key package, list a
group's members, make the key of a device's store, and open or close a
device.

No cryptography is written here. Every key, signature, encryption and check
is OpenMLS's, through its `openmls_rust_crypto` provider, and the encryption
of a device's stored state is SQLCipher's (see "Key storage"). Nothing in the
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

A device's private keys and its groups' state are rows in one encrypted
database file. The key that opens the file is 32 random bytes, and the app
keeps it with `expo-secure-store`: in the iOS keychain, and on Android in
storage encrypted with a key held by the Android Keystore. Neither the key
nor any of that state is ever written to a plain file or to AsyncStorage.
The messages a phone has opened are kept apart from it; "What the app
decided" says where.

- **The file.** A SQLCipher database, written by OpenMLS's own SQLite storage
  provider. Every page is encrypted and authenticated with the key, the
  rollback journal included, so the file shows no table, no group id and no
  identity. The module makes the key from OpenMLS's random source and hands
  it to SQLCipher as a raw key; no passphrase is stretched into one.
- **One conversation at a time.** The provider keeps a group's values in rows
  keyed by the group's id. A send or an opened message writes the message
  secrets of its own conversation and nothing of any other; a test logs every
  row written and checks it.
- **A call is one transaction.** Each call to the module begins a
  transaction, and commits it before it returns. When a call fails, the
  group is dropped from memory, to be read again from the file, so memory is
  never ahead of what is saved. A failure before the commit rolls the
  transaction back, and a failed or interrupted write leaves the last saved
  state: tests refuse a write midway, and copy a file with its journal as a
  power loss would leave them, and in both the device carries on from the
  state before. The one exception is a change that is in the file but could
  not be synced (below): it stays in the file, and a call other than an
  opened message still returns `storage`, so a retry runs against the saved
  change.
  A write is synced to disk before the call returns, because a send whose
  write was lost would later use the same message key again. A commit can
  report a failure after it is already saved (SQLite deletes the journal,
  then syncs the folder), so each transaction that writes also adds one to a
  count in the file; when the commit fails, the count is read back, and the
  module syncs the folder itself. A commit that is saved and synced returns
  its result. One that is in the file but could not be synced could still be
  rolled back by power loss: an opened message returns its text anyway (if
  it is rolled back, it opens again), and every other call, a send above all,
  fails as `storage`, so no ciphertext leaves under a message key that could
  be handed out again.
- **An opened message is kept until the app has saved it.** Opening a
  message uses up its key, so the module writes what it opened to into the
  store in the same transaction, and the same bytes return it again, after a
  restart too, until the app calls `forgetOpened` for the group once the text
  is in its own file. An app stopped between the two opens the same rows
  again and loses nothing. The text sits in the encrypted store meanwhile,
  overwritten when it is deleted, and is sealed with the store at sign-out. A
  commit is kept the same way: what it came to, its kind and the epoch after
  it, returns for the same bytes until `forgetOpened`, so an app stopped after
  applying a commit but before saving its file still moves to that epoch.
- **This device only.** The key is stored as
  `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: readable after the phone's first
  unlock, so a push can be opened while it is locked, and never copied by a
  backup or to a new phone. A restored copy would be a second phone running
  the same MLS state, which breaks the group for both. A new phone is a new
  device: it makes its own keys and is added to each conversation.
- **Where the file goes.** The module takes a path and the app chooses it:
  Application Support, left out of backups. The module needs two things of
  that folder: the phone never clears it on its own, so not the cache folder,
  and it can be read after the first unlock.
- **One file, one device, open once.** The module refuses to make a second
  device in a file and to open a file that is already open, since two copies
  of a group in memory would each hand out the same message keys. It knows
  an open file by its device and inode numbers, so another spelling of the
  path or a hard link to the file is refused too. A file with a second hard link
  does not open at all: SQLite finds the journal of a write cut short by the
  name the file was opened under, and could miss it under the other name. A
  path whose last part is a symbolic link does not open or create either, and
  the link is never followed: SQLite keeps the journal beside the file the
  link names, so the folder the module syncs after a commit that failed late
  would be the wrong one. A
  path has to be absolute: SQLite reads some other names as a database in
  memory or as a URI.
- **Reinstall.** iOS keeps keychain items when an app is deleted and deletes
  the app's files, so a reinstalled app can find a key with no file to open;
  Android keeps neither. "What the app decided" says what the app does then.

The key is 32 bytes, one small keychain item. The file for one member of a
50-member group is 217,088 bytes. On an Apple M1 Max outside the simulator,
with the state in a file, a send takes 0.7 ms and an opened message 0.7 ms,
against 0.07 ms for each with the state in memory: nearly all of it is the
synced write. Staging an add takes 1.9 ms and clearing it 0.7 ms. (The
simulator build CI uses is unsigned and has no keychain, so the flow there
reports the keychain step as unavailable and checks the rest, the encrypted
file included.)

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
| Added to each app build | Nothing to compile; the linker reads a 4.8 MB library (9.8 MB since the encrypted store) | 27 s to install the compiler and its targets, then 92 s to compile for an iPhone, or 85 s for the simulator on an Apple chip: about two minutes |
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
run before the app can use it. That figure is from before the encrypted
store. SQLCipher is now compiled into every library, and OpenSSL into the
Android ones, which have no system cipher library to call: the four files are
50.2 MB on disk, up from 20.2 MB, and on the same Mac the three iOS targets
build in about two minutes together and the two Android ones, OpenSSL
included, in about two and a half. Two builds of one source with the pinned
tools give the same bytes, so the workflow compares what it builds with the
committed files and fails on any difference: a committed library that does
not come from the committed source cannot pass. The module's README says how
the build is kept the same and how to move a pinned tool.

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

These tables were measured before a device's state moved into an encrypted
file. The devices in them are kept in memory, as the scenarios' devices still
are, so the times stand; the fifth scenario is now a device closed and
reopened from its file, and the route runs two more: a change the server
refuses is taken back, and each conversation's state is saved on its own.
"Key storage" has what a file adds to a send and an opened message. The app
size and cold start below have not been measured again with SQLCipher in the
library.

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
That one matters here, and the module closes it for itself: see "What the
module decided".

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
five, none of which the module can be made to reach. The workflow ignores
exactly these five and fails on any other. `cargo deny` reads only what the
phone library is built from, which leaves out `libcrux-kem`, so
`rust/deny.toml` ignores the other three:

| Advisory | Crate | Why it does not apply |
| --- | --- | --- |
| [RUSTSEC-2026-0330](https://rustsec.org/advisories/RUSTSEC-2026-0330), [RUSTSEC-2026-0331](https://rustsec.org/advisories/RUSTSEC-2026-0331) | `libcrux-kem` 0.0.9 | In the lockfile only as an optional dependency of `hpke-rs`; `cargo tree` shows it is compiled for no target |
| [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620) | `curve25519-dalek` 4.1.3 | Only its AVX-512 backend, which in 4.1.3 exists only on x86-64 built with a nightly compiler. Phones are ARM and the library is built with a pinned stable compiler |
| [RUSTSEC-2026-0387](https://github.com/RustCrypto/crypto-bigint/pull/1365) | `crypto-bigint` 0.5.5 | Timing leaks in big-integer arithmetic used by the P-256 and P-384 suites. Ciphersuite 1 uses X25519 and Ed25519, which do not go through it |
| [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459) | `libsqlite3-sys` 0.35.0 (the bundled SQLite 3.46.1, under SQLCipher 4.6.1) | SQLite can return stale memory of its own process to a query when it opens a database beside a write-ahead log (`-wal`) file that someone crafted. The module never turns write-ahead logging on, and refuses to open a store that has a `-wal` file beside it, so no such file is read. A database file not written with the store's key fails page authentication on its first read. And what a query returns goes only to OpenMLS inside the same process; no call hands a row back. No release of the crate fixes it for SQLCipher: the advisory says the SQLCipher build of the patched release is still affected |

`cargo audit` also warns that `proc-macro-error2` is unmaintained
([RUSTSEC-2026-0173](https://rustsec.org/advisories/RUSTSEC-2026-0173)); it runs
only while compiling and is not in the library.

The `curve25519-dalek` and `crypto-bigint` ones are compiled into the library
even though this suite does not reach them. They go away when
`openmls_rust_crypto` moves to the patched crates. The SQLite one goes away
when `openmls_sqlite_storage` allows a `rusqlite` whose SQLCipher is patched;
re-read it at each OpenMLS move.

**Licences.** OpenMLS is MIT. The crates compiled into the library are MIT or
Apache-2.0, except the dalek crates and `subtle` (BSD-3-Clause) and `hpke-rs`
with its two companion crates (MPL-2.0). MPL-2.0 allows linking into the app
unchanged. The encrypted store adds SQLCipher (a BSD-style licence that asks
for its notice in the app), SQLite (public domain), `rusqlite` and `refinery`
(MIT), and, in the Android libraries only, OpenSSL (Apache-2.0). The app shows
every one of these notices under Profile › Open source licenses, from
`rust/licenses.json`, which `mobile/scripts/licenses/rust.js` writes from the
crate's dependencies and CI checks is current; `cargo deny` fails the job on a
licence outside `rust/deny.toml`'s list.

**Verdict.** OpenMLS meets every bar set for this trial: it builds for all
five targets, the four scenarios pass on the simulator, no published advisory
is open against the pinned version or reaches this ciphersuite through a
dependency, and the costs are small (1.05 MB of IPA, no measurable cold-start
change, single-digit milliseconds for a 50-member group). The alternative,
mls-rs, is not recommended: nothing found here calls for it, and it has no
independent audit. Two things are not proven and are carried forward: the
crypto and storage providers were outside the audit, the SQLite provider the
module now uses included, and the scenarios have not run on an Android
emulator or on a phone.

## What the foundation decided

The tables and functions are in
`supabase/migrations/20261231000000_encrypted_messages.sql`; the access rules
are in [`docs/security/tenancy-model.md`](../security/tenancy-model.md),
"Messages".

**One ordered log per conversation.** Every row gets its sequence number from
the server, under a lock on the conversation, so numbers only increase and
never tie. They are not gap-free: a device never sees welcomes addressed to
another device, and removing a device deletes the welcomes addressed to it, so
a phone pages by sequence number and never waits for a missing one. A commit is taken only when it was made in the conversation's current
epoch; one made in any other is refused and stores nothing, and the device
applies the commit that won and tries again. Application messages are held to
the same rule, so a phone always catches up before it sends. A commit, its
welcomes and the pending changes it settles are stored in one transaction.

**Group size.** A person may have five devices. A chat holds at most 100
people. A group's or team's chat follows the group or team, and an event's
chat its hosts and answers; none has a cap of its own.

**Key packages.** A device keeps at most 100 unclaimed. Each is handed out
once, to someone who can post in a conversation the device's owner can read.
There is no last-resort package: a device with none left can't be added until
it uploads more. One member can claim at most two a day for the same device
and conversation, and at most 20 a day for the same device across all
conversations, so asking again, or asking in each of many shared
conversations, takes at most a fifth of a device's supply. Several members
together can still take it all; the owner's phone then uploads more.

**Removal.** The server queues it and the next member device to come online
commits it: when someone leaves a group, team or chat, when an account is
deleted, and when a person removes a lost phone. The server stops delivering
to a removed person in the transaction that removed them. Until a device
commits the removal the removed phone still holds the keys of that epoch, but
is given no new rows to open.

**Additions.** Queued the same way once a conversation has its first commit.
A first commit also queues every device of a current member it carries no
welcome for, so someone who joined while it was being prepared is not left
out.

**Live delivery.** A trigger broadcasts the conversation id and the newest
sequence number to each person who can read the conversation at that moment,
on their own private topic `messages:<profile_id>`, and devices fetch the rows.
The readers are chosen on every insert, so someone who leaves stops being told
at once, even with a channel still open. One channel per person also carries
the broadcast for the welcome that adds a phone to a conversation it has not
opened yet. Typing… and Seen are
encrypted application messages, so nothing about them is broadcast or stored
apart from the row.

**Rate limit.** 120 rows a minute for a device and 240 for a person, welcomes
not counted. Every reaction, edit, Seen and Typing… is a row, which is why the
numbers are that high. What a device stored in the minute before it was
removed still counts against its owner for a minute after.

**Photos.** The phone encrypts each photo with a fresh key and uploads the
ciphertext; the key travels inside the message. The server has a file and no
row that names it.

## What the module decided

**Where the state lives.** One random key in the keychain or Keystore, and
the state in an encrypted database file written one conversation at a time;
"Key storage" has the detail. The library is SQLCipher 4.6.1, through
`rusqlite`, under `openmls_sqlite_storage`, the SQLite storage provider the
OpenMLS project publishes for this OpenMLS release. Why that and not a file
per conversation sealed with an AEAD from the RustCrypto crates:

- Nothing of the storage is ours. The tables, statements and migrations are
  OpenMLS's, the page encryption (AES-256 in CBC mode with an HMAC-SHA512 over
  each page) is SQLCipher's, and the primitives under it are the platform's:
  CommonCrypto on iOS, OpenSSL on Android. The other way needed a storage
  provider, a file format, a nonce scheme and an atomic file replace written
  here, which is the code this project should not be writing.
- "A failed write leaves the last saved state" is a property of a SQLite
  transaction, tested for decades, not of rename-and-sync code of ours.
- SQLCipher is open source, widely deployed in phone apps for exactly this,
  and keeps to SQLite's file format.

What it costs: C in every library build, OpenSSL built into the Android
libraries and into the Linux test job, libraries about twice the size, the
`refinery` migration crate in the dependency tree, and one advisory against
the bundled SQLite that has no fixed release for SQLCipher (the table under
"Dependency advisories" says why it is not reached). Like every storage
provider, it was outside the OpenMLS audit.

This is also where the audit's storage finding is handled. OpenMLS changes a
group in memory and then writes it, and reports some failed writes as other
errors. The module does not rely on which: every call is one transaction,
and any failure rolls it back and reads the group again from the file before
it is next used.

**Stage, then merge.** Adding or removing a device stages a commit and
returns it; the group does not change. The phone sends the commit and then
merges it, if the server stored it, or clears it, if the server refused it
because another device's commit was stored for that epoch first. A staged
commit is saved like everything else, so it survives the app stopping before
the answer arrives: after a restart the phone fetches what the server stored,
and the module merges the staged commit when it comes back and drops it when
another device's commit does. The module knows its own commit by a SHA-256
digest of the exact bytes it staged, because a device cannot open a message
it sent and the sender named on a message is not proven until it is opened.
The phone names the commit, by its bytes, when it merges or clears, and the
module settles only the commit with that digest: an answer that arrives after
its commit was settled another way, and after a later one was staged, changes
nothing. A commit staged before a restart, whose bytes the phone no longer
has, can be cleared without naming it.
While a commit is staged the module refuses to stage another or to encrypt a
message; OpenMLS itself would allow the message.

A cleared commit leaves the group as it was: the same members, epoch, tree and
secrets, and nothing staged. A test compares every row of the store before
staging and after clearing. One value differs, and has to: the commit was
encrypted before it was sent, so the key that encrypted it is used up in the
device's own message keys for that epoch. Putting that key back would encrypt
the next commit with the key and nonce of the refused one, which the server
has already seen. The encrypted file itself also differs after any write,
since SQLCipher gives a page a new IV each time it is written.

The phone must clear only a commit the server is known to have refused. If
it clears one the server stored, the keys of the next epoch are gone and the
device has to be added to the conversation again.

## What the app decided

**A conversation with no welcome yet.** A phone can be listed in a
conversation before any device has added it, for example before the
conversation's first commit, or before the other person has opened Messages.
Its list shows the conversation with "Messages will appear when <first name>
is next in the app". Nothing is broadcast until a welcome for the phone is
stored; its person's own topic carries that broadcast, and the phone joins
then. In a group's or team's chat no one person lets the phone in, so once
the chat has had its first commit the line reads "Messages will appear when
someone in this chat is next in the app"; before that commit any phone can
make it, and nothing is said.

**Group and team chats.** The phone opens a group's chat and a team's chat
like any other conversation. The server lists one to whoever can read it,
before anyone has written, and its people are the group's or the team's
members, read from `group_members` or `team_members`; nobody is added or
removed by hand, and there is no leaving. Its title is the group's name, or
"<team> · <group>". Muting one makes the person's own `conversation_members`
row on first use, since for these kinds that row holds only their read point
and mute. A message from someone who has since left keeps their name.

**Event chats.** An event's chat works like a group's: listed before anyone has
written, with no adding by hand and no leaving. Its people are the event's
hosts and everyone whose own answer is Going or Maybe, computed on the server
on each check. Its title is "<event> · <group>", from `event_chats()`, or
"Event chat" when the event can't be read. That call also gives the time the
chat closes, which each phone keeps and acts on by its own clock; the server's
refusal is what holds. Someone can leave and come back within minutes, so a
phone commits removals before adds here: a person added again joins with new
keys. Until another phone commits, theirs still holds the old keys, which would
open what was sent while they were out. So the server keeps the newest row
stored before each person last came in, `event_chats()` gives them their own,
and their phone deletes every message up to it and opens none of those rows.
What they send and read after it stays, whenever the commits land.

**When Messages opens.** A phone opens its session when the app starts and
each time it returns to the front, without the Messages tab being shown, so
the membership changes the server queued are committed by whichever member's
phone is next in front. A phone that never set Messages up does it there too,
at sign-in, so the first message to it and its notification arrive before the
tab is ever opened. Two things hold it back: messages locked on this phone
("Signed out" below), and a build without the lock module, which today is any
Android build, where Messages doesn't open at all.

**History.** A device opens what was sent after it joined; MLS gives it keys
from the epoch it joins and none before. A person added to a chat later, or a
second phone, sees one line at the top of the conversation, "Messages before
you joined aren't shown", and nothing earlier. In a group's or team's chat
that line and the encryption line are one: "Messages before you joined aren’t
shown. Chats are end-to-end encrypted."

**Reinstall.** A reinstalled app on iOS finds the store's key in the keychain
and no file for it to open. The first time Messages opens, it deletes the key
and registers as a new device, with new keys, and is added to each
conversation like any other new phone.

**What travels inside a message.** Every application message is a small
versioned JSON body, encrypted like any other: text with its mentions, an
edit, a delete, a reaction, Seen, Typing… and a chat's name. The server
stores each as an `application` row and cannot tell one from another, so the
phone counts unread itself, from text messages only. A phone applies its own
edit as soon as the server stores it, so another phone's earlier edit can
reach it afterwards; the phone keeps the row number of the edit it shows and
skips an older one, so every phone ends on the same text.

**Identity and group id.** A device's MLS identity is
`<profile id>:<device id>`, and a conversation's MLS group id is
`<conversation id>:<device id of the phone that created the group>`. Nothing
in a group id is random, so a phone that created a group and lost the race
for the conversation's first commit, or was closed before it heard the
answer, finds the same group again and can let it go.

**Who sent it.** MLS proves a message came from a member of the group, and
the member's credential names a person and a device; but each phone writes
its own credential, so a member could make one naming someone else. Before a
message is shown, the phone checks the credential against the server: the
device it names has to be the one the server stored the row for, and the
person it names has to be the one the server registered that device to.
`conversation_devices()` lists, to someone who can read the conversation,
the devices of everyone who reads it now and every device that has stored a
row in it, each with its person. The phone keeps that list in the
conversation's file and reads it again only when a page holds a device it
doesn't list, once per catch-up, and after a commit, which could let in a
device the list doesn't name yet. A message that fails the check, or whose
device is still unknown after that read, is hidden like one that would not
open. A device the server later removes stays in the phone's list as gone:
its earlier messages, whose rows the server no longer ties to a device,
still show, and nothing new is accepted from it. A device removed after a
page was fetched and before the list was read is listed as gone while its
row still names it; the phone fetches that row once more, by when the server
no longer ties it to the device, and checks it like the device's earlier
messages. A row that fails a second time is hidden, so it never holds up
the rest of the conversation. A row with no device is
believed only from a device the server has stopped listing, and the phone
reads the list again before it opens one, so a member can't name a phone
that is still listed and then remove their own to pass the check. The phone also checks a
message naming the viewer against the viewer's own devices, and checks the
identity in each key package it claims before adding it: it has to name the
person and the device the package was claimed for.

**The first commit.** A conversation has no MLS group until someone has a
message to send and another person in it has a registered device. Until
then the sender's phone holds the message, shown as "Waiting for <first
name> to open Messages", and sends it the first time the app is in front
after the other phone has registered. When two phones commit first at once,
the server keeps one; the other clears its staged commit, joins from the
welcome the winner sent it and sends what it was holding. In a group's or
team's chat the first commit claims key packages only for the people
`conversation_devices()` lists, the current readers who have a device, not
for the group's or team's whole list: a claim for someone who can't read the
chat is refused, and one refusal ends the commit. Everyone else is added
from the pending changes once their phone registers.

The group is named after the phone that made it, and that phone never gets a
welcome to find it by. When its person leaves a chat and comes back, the phone
finds the group again from its own first commit among the server's rows, then
applies the commit that removed it before it takes the new welcome. A group
whose first commit lost has no such row, so it is never taken for the live one.

**Removing someone else's message.** A leader can remove anyone's message in
their group's chat, and a team lead in their team's. A group's leader is not
thereby a team's lead, and a church admin gets nothing by that role. The
removal travels as a delete, encrypted like any other. A phone that opens a
delete from someone other than the message's sender, in a group's or team's
chat, keeps it in the conversation's file and asks the server whether that
person leads the group (`group_members.role = 'leader'`) or the team
(`team_members.is_leader`). A yes applies it: the message reads "Removed by a
leader" or "Removed by a team lead", its photos go from the phone, and the
author's phone removes the stored files, which only their uploader can. A no
drops it and changes nothing. A failed read keeps it waiting for the next
catch-up. The leader's own phone confirms the same way before it shows the
removal. In a direct message or a chat people made, a delete from anyone but
the sender is ignored with no read at all.

In an event's chat every host can remove a message until the chat closes, and
it reads "Removed by a host". The phone asks `event_chat_hosts()`, which
answers for people in the chat only. A phone that catches up after the close
still applies a removal sent before it.

**Seen in a group's, team's or event's chat.** A phone that has read to the newest
message sends its read point inside the chat, as one more application row,
never marked for a notification, once per newest message. The sender's
latest message shows Seen once anyone else's read point is at or after it,
with who they are; the sender's own other phone does not count. Direct
messages keep the Seen they had. A chat people made shows no Seen, and its
phones send none.

**Someone removed from a group or team.** The server stops delivering to
them in the step that removes them, and the next member's phone commits
their devices out of the chat. Their own phone deletes the chat and its
messages the next time the app is in front, once it holds a file the
server's list no longer names and has read that the person's own
`group_members` or `team_members` row is gone. With the row still there the
chat is only switched off, and what was read stays for when it is back on.
A failed read deletes nothing.

For an event's chat the phone asks `event_chat_mine()` instead, which looks past
the switches: false means the person is out or the event is gone, and the
phone deletes the chat. True means it is only hidden, and it stays.

**A commit whose answer is lost.** The phone saves a commit's request before
it sends it. With no answer, the commit stays staged; a catch-up merges it
when the server hands it back and drops it for another device's commit. When
a catch-up finds neither, the phone sends the same request again rather than
clearing it, because a first copy can still land after that read: the server
takes one commit for an epoch, so the same bytes are stored once, or refused
because the epoch moved, and the next catch-up shows which commit won. Only
a refusal that the unchanged request would always get clears it.

**Changing a message whose send had no answer.** A message the phone handed
to the server without hearing back may be stored. Before it is edited or
deleted, a catch-up looks for it by id, since the server hands a phone's own
rows back; found, the change is sent like any other, and not found, the
person is asked to try again. Tapping Not sent sends it again under its id,
which the server stores once. Only a message never handed to the server is
changed on the phone alone.

**Opened messages.** The module opens a message once, so the phone keeps
what it has opened (the module holds the text only until this file is
saved): one JSON file per conversation under
`Application Support/messages/<profile id>/`, beside the device's encrypted
store. The folder is left out of iCloud and computer backups and protected
by iOS Data Protection until the first unlock after a restart; the app adds
no encryption of its own to these files. They are never in AsyncStorage or
the cache. Leaving a chat, being removed from a group or team (for its chat)
and deleting the account delete them. Signing out seals them, the store and its
key ("Signed out" below). The native code
for the folder is `mobile/modules/two42-files`, iOS only; Android has no
such folder yet, so Messages does not open there.

**Known limits of the first version.**

- A phone signed out for more than 84 days can't be added to a conversation
  that starts after its last key packages ran out (item 2 below). The
  conversations it is in are not affected.

- The sender check needs the server's list of devices for the
  conversation. A message whose device the server removed before this phone
  ever read the list, such as one sent just before an account was deleted,
  has no device to check against, and is hidden. Fetching it again does not
  help: the list no longer names the device.
- The server's own row of who sent a message is the one this phone checks
  against, so a server that lies about it is not caught. Item 1 below covers
  what a phone could check without it.
- A chat's name reaches a person added later only with the next commit that
  adds someone. Nothing in the app adds a person to a chat yet.
- The server keeps no history of roles, so a phone checks a leader's or team
  lead's role when it processes their removal of a message, not as of when it
  was sent. A phone that catches up after the leader stepped down ignores a
  removal the other phones applied. Closing that needs a server record of
  removals.

## Signed out

Signing out keeps a person's messages on the phone, locked, so signing back in
on it needs no backup. `mobile/src/data/messages/lock.ts` holds the rules and
`mobile/modules/two42-lock` the native code.

**What is locked.** Everything the phone holds for the person: the opened
messages, the photos, the MLS store, the store's key, the Messages key and its
id. Each file is sealed with AES-GCM under one random 256-bit key, bound to the
person, the time and its place, and read back before the readable copy is
deleted. Conversation ids are in the sealed index, not in file names.

**The key.** The random key is wrapped to a P-256 key made in the phone's Secure
Enclave. Wrapping uses the public half, so locking never asks for anything.
Unwrapping needs Face ID, Touch ID or the passcode. iOS deletes the enclave key
when the passcode is removed, and a new passcode doesn't bring it back. two42
holds no part of the key, and the server has nothing that helps open the lock.

**When it happens.** Signing out by hand locks at once, then tells the server
the time (`devices.signed_out_at`), also when the lock failed, since a later run
that locks has no sign-in to tell it with. A sign-in that ended on its own is found the
next time the app runs, by the saved sign-in being gone from the keychain. An
offline start with an expired token is not that: auth-js reports nobody signed in
but keeps the saved sign-in, and a keychain that can't be read decides nothing.

**Signing back in.** The phone asks once. After the prompt everything is put
back, the same device carries on and catches up, and the server is told the
phone is in use. The device stayed registered, so what was sent meanwhile was
encrypted to it. Canceling deletes nothing: Messages shows a locked line with
**Try again**, and the lock's first day stays. While the messages are locked
nothing opens a session, so no second device is made.

**With a passkey.** Signing in with one and opening the lock are two prompts, the
passkey's first. The passkey's secret doesn't open the lock, and deleting the
passkey doesn't touch it. The restore that follows a passkey sign-in ("The
passkey's secret" below) waits for the lock's prompt and does nothing while the
messages are locked or once backup is on. After a password sign-in the lock's
prompt comes before the offer of a passkey. While the messages stay locked the
phone can't tell whether the stored backup is its own, so the offer isn't made
or used up, and a passkey added in Settings only signs the person in, which the
page says.

**When a lock ends for good.** After 90 days by the phone's clock; when the
passcode was removed; or when the server says the account is gone. Each run of
the app adds the time since the last one to a total it keeps, so setting the
clock back doesn't take off days already counted. Days that pass between two
runs with the clock set back in between can be missed, and a clock set forward
counts the days it skipped. The app then deletes the
sealed files, says why once, and sets the phone up as new. A nightly job deletes
the `devices` row of a phone signed out by hand 90 days ago, which queues its
removal from each conversation. A sign-in that ended on its own reports no date,
so its device stays until the person signs in there again.

**A phone with no passcode** has nothing for the enclave key to depend on, so it
can't lock. Signing out by hand deletes the messages, after the page says so. For
a sign-in that ended on its own, the app first asks `sign_in_state()`, with no
session, and deletes only on `ended` or `no_account`. Any other answer deletes
nothing, hides the messages and asks again on the next run. The passcode is read
again just before acting, so one set meanwhile locks instead.

**What someone holding the signed-out phone can reach.**

| State | Reachable | Not reachable |
| --- | --- | --- |
| Locked | The sealed files, and a record of the person's id, the device id, the sign-in's id and dates | Messages, names, conversation ids and every key |
| Locked, and they know the passcode | In the app, nothing without that person's sign-in. Someone who can also run changed code on the phone could show the prompt, pass it and read the messages | |
| The sign-in ended on its own and the app hasn't run since | The readable files and keys, as while signed in: behind the phone's own lock and its first-unlock protection | The text of notifications sent after the server ended the sign-in |
| The same, with no passcode | The same, with no phone lock in the way. The early warning in Messages is for this | The same |
| No passcode, and the server's answer is still unclear | The readable files, by reading the phone's storage. The app shows none of it, and the notification extension has no key | |
| Deleted, past 90 days once the app has run, or the passcode removed | Nothing of the messages | Everything |

A phone that held no messages at sign-out has its files deleted, not locked. If
the person had tapped **Not now** on Home or **Start fresh**, a record of that
stays under their id, so the phone doesn't offer the restore again.

Only the phone can delete what it holds, so the 90 days and a deleted account
take effect on it the next time the app runs there.

Someone else who signs in on the phone sees nothing of it: every answer the app
gives them is the one a phone nobody else used gives, and a test compares the
two. What stays on the disk is a folder named by the first person's id, which the
app never shows.

`sign_in_state()` answers anyone who asks, in one word, about a pair of ids. Both
are random UUIDs only the phone and the server hold, so it lists nobody. Nothing
logs a key, and `open` is the only call that returns one.

**What is checked, and where.** `messages.lock.test.ts` runs the rules on a
stand-in for the native module, `messages_signed_out_phones_suite.sql` the
server's side, and the type check and sealing of the Swift ran on a Mac. The
enclave key and the prompt run only on a real iPhone.

## Pushes

**What the server sends.** The sender's phone calls the seven-argument
`mls_message_send(…, _notify)` with `_notify` true for a new text, photo or
mention, and nothing else; every other row, and every row from an app version
before pushes, goes through the six-argument form and is never marked. A
trigger on a marked application row asks the `send-message-pushes` edge
function, over `pg_net`, to push it, with the row's id and org. The function
pushes it to everyone `conversation_readers()` names but the sender, anyone
who muted the conversation and anyone who blocked the sender, on each phone
with **Messages** on in Settings › Notifications. The push reads "New
message", is marked mutable, its thread is the conversation id, so a
conversation's pushes group together on the phone with or without the
extension below, and its data carries the conversation id, the sequence
number and the ciphertext in base64; a row too long for Apple's
4 KB limit goes without its ciphertext. Nothing the server logs holds more
than ids and counts.

**A phone that was signed out.** Just before each batch goes, the function asks
`push_devices_signed_in()` which of its phones still have the sign-in that
registered them. Any other phone gets the push without the ciphertext, so it can
only show "New message", even before the app has run and locked anything. A
failed answer counts as signed out: a mistake then costs the text and not the
notification. A phone with no recorded sign-in counts as signed out, so one
registered before sign-ins were recorded gets no message text until the app next
registers it.

**Mute is the server's to apply, for now.** The ticket wanted mute decided
on the phone, so that a mention in a muted conversation still shows. Hiding a
push the server already sent needs Apple's notification filtering
entitlement, which hasn't been granted. Until it is, the server skips anyone
who muted the conversation (`conversation_members.muted`, which the person
sets from the conversation's details), and a mention there shows only when
the app is opened. Once the entitlement is granted, the server stops skipping
muted people and the extension hides a muted conversation's push unless it
mentions the person.

**What the phone shows.** A Notification Service Extension
(`mobile/plugins/notification-service/`, added to the build by
`mobile/plugins/withMessageNotifications.js`) runs before the push is shown.
It tries to open the row: in a direct message the title
is the sender and the body the start of the text; in a chat the title is the
chat, the subtitle the sender. A mention of this person reads "<name>
mentioned you", and a message of photos alone reads "Photo". Anything it
can't open keeps "New message". Tapping a push opens the conversation.

**How the extension opens the store without writing it.** The extension is a
second process, and the module keeps a device's groups in memory while its
store is open: a second process that opened and wrote the store would leave
the app's copy behind, and the app would then write over what the extension
did, or hand out a message key twice. So the extension never opens the
app's store:

- The store lives in the app group the two share
  (`<group container>/Library/Application Support/messages/<profile>/device.store`).
  The app moves it there from its own folder the first time it opens Messages
  in a build with the extension, before it opens the store, and only when no
  journal of a cut-short write is beside it; otherwise it opens it where it
  is and tries again next time. A move, never a copy or a link: a second hard
  link makes the store refuse to open.
- The app shares three more things there: who is signed in
  (`current.json`), each conversation's MLS group id, kind and title and the
  names of the people in them (`<profile>/push.json`, written when the
  conversation list is built), and the store's key, in a keychain item of the
  app group (`mls.push.<profile>`), with the same
  `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` protection as the key itself.
  Signing out deletes all three first, before anything slower, and then clears
  the notifications already on the phone. After a sign-in that ended on its own,
  the app does that when it next runs.
- The extension copies the store file to its own temporary folder, opens the
  copy with the shared key, opens the one row, and deletes the copy. The
  copy is taken only while no journal is beside the store, and thrown away if
  the file's size or modification time changed while it was copied, so it is
  never half of a write; one that slips through fails to open or to decrypt,
  since every page and every message is authenticated, and the push reads
  "New message".
- Opening the row uses up its message key only in the copy. The app opens
  the same row from its own store when it catches up, as it would have
  without the push.
- A row the copy can't open, such as one sent after a commit the app hasn't
  applied yet, reads "New message".
- `mobile/modules/two42-mls/rust/tests/push_copy.rs` holds the library to
  both: a row opened in a copy of the open store leaves the store's rows as
  they were and still opens in the store, and a copy taken before a commit
  can't open the rows after it.

**Turned on by a build switch.** The extension and the app group are added
only when the build sets `TWO42_MESSAGE_EXTENSION=1`, because a build that
asks for an app group Apple hasn't registered fails to sign. Until then every
message push reads "New message" and the store stays where it was. Android
has no extension yet: an FCM data message would let the app do the same.

## Backup

A person can keep a backup of their opened messages, so a new phone can show
them. It is not a copy of the MLS store: a restored store would be a second
phone running the same state. A phone that restores is a new device, added to
each conversation as any new phone is, and the backup gives it the history
it could never open itself.

**What is in it.** For each conversation the phone keeps a file for: its kind
and name, the messages the server stored (text, mentions, reactions, edits,
replies, removals by a church admin, and each photo's storage key with the
per-photo key that opens it), the read point, the cursor and the server epoch.
No group id or epoch of the phone's own, no staged commit, no device list and
nothing waiting to send. Photos are not uploaded again: the restored phone
fetches and opens each one from storage with its key, as the phone that
received it did.

**The key.** The Messages key is 24 characters of Crockford's base32, 120
random bits from the module's random number generator. The phone keeps a copy
in the keychain (`msg-backup-<profile id>`,
`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), so it can keep the backup current; it
is sealed with the messages at sign-out. While backup is on, Settings shows it to copy, share or
write down, to anyone who has the unlocked phone, who can already read the
messages. The key reaches the server only sealed for a passkey, and is never
logged. Earlier versions of the app saved it as a website password under the
web app's host; the key field still takes one from AutoFill, but the app no
longer saves it there, because a password app would then offer it on the
sign-in page.

**Two ways to open one backup.** The backup is sealed with the Messages key
and nothing else. A passkey opens it one step removed: beside the backup is the
Messages key itself, sealed with the passkey's secret. Either way there is one
backup, so there is no second copy of the messages, a key and backup from an
earlier version work unchanged, a new key can replace a leaked one, and storing
new messages never needs Face ID.

**The passkey's secret.** WebAuthn's PRF extension gives 32 bytes that depend on
the passkey and a salt. The salt is fixed and public: `two42 messages backup v1`
in ASCII, padded with zeros to 32 bytes. It is fixed because signing in with the
passkey must be able to ask for the same secret before it knows who is signing
in, and it can be, because every passkey gives its own secret for it. The secret
is the key input to `backupSeal`, below. The Argon2id pass adds nothing over 256
random bits; it is there because the library has one sealing function.

What is sealed is JSON: `{v: 1, profileId, keyId, key}`. After opening it the
phone checks that `profileId` is its own person and `keyId` the one stored
beside it, and after fetching the backup that it has that `key_id` too.

**The passkeys.** Made by Supabase Auth's registration under the web app's host,
with user verification required, and the same ones a person signs in with. They
can have several, one in each password app. When turning on backup, and Supabase
names passkeys the person already has, the phone uses one of those. A passkey
added in the app while backup is on gets its own sealed copy of the Messages
key; one that gives no secret is still added for signing in, and the person is
offered the key. One added on the website gets none, since the web app never
asks for the secret. Deleting a passkey from the account deletes no sealed copy:
it still opens the backup while the password app has it. Neither app tells the
password app to drop it. The registration sent to the server is built
field by field with `clientExtensionResults` empty, so the secret can't go with
it. A request for the secret alone uses a challenge the phone makes, its answer
is sent nowhere and proves nothing to the server, so restoring works even while
passkeys are off there. A password app may give no secret, or only when the
passkey is used, so the phone checks when it makes one and again when it uses
it; with no secret the person gets the key instead.

**Sealing.** In the Rust library (`backupSeal`, `backupOpen`): Argon2id over
the key's characters with a new random 16-byte salt, 19 MiB, two passes, one
lane, makes a 256-bit key that never leaves the library; AES-256-GCM from the
OpenMLS provider seals the JSON with a new 12-byte nonce. The sealed bytes
start with a version, the Argon2id costs, the salt and the nonce, and all of
that is bound in as associated data, so a changed cost fails like a wrong key.
Opening refuses costs above 256 MiB, ten passes or four lanes.

**What the server sees.** `messages_backups` holds one sealed blob per person,
when it was written, and a `key_id`: how large a person's history is, roughly,
and when their phone last stored it. For each passkey that opens it,
`messages_backup_passkeys` holds the passkey's credential id, which is public,
the `key_id`, and the sealed key, which the server cannot open. The two older
columns on `messages_backups` hold the one passkey that an app version from
before the list knows of, and triggers keep the two in step. Nothing in it checks a key. The `key_id` is
a random UUID the phone makes with each key, not derived from it; it only tells
which key the blob is sealed with. The phone stores a new
blob 30 seconds after its conversations change, and when the app leaves the
front with one waiting. A phone stores nothing until it has made a key or
restored, so a new phone never writes over the backup it could restore.
A reinstalled app is a new phone too: when it registers as a new device it
deletes the `key_id` the keychain kept, without which it stores nothing.

**Never over a backup this phone can't open.** Turning backup on, with a passkey
or a key, reads the stored row first. When one is there under a `key_id` this
phone doesn't hold, nothing changes and the person is sent to restore it; when
the read fails, nothing changes either. The one exception follows **Start
fresh**: the phone names the `key_id` it would replace, the person says yes to
that, and only that row is replaced. The write itself carries the check: an
update that matches only the `key_id` just read, then an insert, which the
table's primary key refuses while any other row is there. So a backup another
phone stores in between is left alone.

When no answer comes to the first store of a new key's backup, the phone keeps
the key as unconfirmed, with the `key_id` it was replacing, and stores the
backup again every 30 seconds, when the app comes back to the front, after a
restart and before a sign-out, until the server confirms it. Each try replaces
only the row it was replacing or its own, or adds one when there is none. When
another phone has stored a backup since, this phone turns its own backup off.
A key made to be read is marked in the keychain beside its id until the person
copies it, shares it or taps Done; until then Messages offers to show it.

**The sealed key is checked.** Each time Messages comes into view, a phone with
backup on compares the stored sealed keys with those it holds under the same
`key_id`, and writes back its own where one is missing or differs.
Otherwise the passkey would open nothing while Settings says backup is on. A
phone that restored with a typed key never opened the sealed key it was handed,
so it writes none back: its copy could be the damaged one, and another phone's
the good one.

**The try limit.** The server cannot tell a right key from a wrong one, so it
counts reads of the ciphertext instead: `messages_backup_fetch()` hands it out
five times an hour and then answers only with when the next try can be made.
The phone reads it once per try, with a key or a passkey. Reading the sealed key
is not counted: guessing the secret that opens it is out of reach, and the
backup it leads to is still counted. A changed app could read it once and guess
offline; the key's 120 bits are what stop that, and Argon2id makes each guess
cost 19 MiB and two passes.

**Turning on backup while it is on** changes nothing. A phone whose own backup is
stored or waiting makes no key, by passkey or by key, because the one its person
saved would stop working without a word. Only **Make a new key** replaces it.

**Making a new key** seals a new backup with it in place of the last one, with a
new `key_id`, so the old key opens nothing. The phone first asks for each
passkey that opened the old backup, in turn, and seals the new key for those the
person confirms, in the same write as the backup
(`messages_backup_replace()`). The others stop opening it, and the page says so;
with no secret at all, nothing changes. A passkey that started opening the old
backup after the phone asked stops the write, and the person tries again. A phone whose `key_id` is
no longer the stored one makes no key: another phone has replaced the backup or
turned it off, so this one turns its own off. An app that knows nothing
of passkeys writes only the backup and its `key_id`, and a trigger then drops
the sealed copy of the old key. A phone keeps the backup current
only with an update that matches its own `key_id`; when that update finds no
row, another phone has made a new key or turned backup off, and this phone turns
its own backup off and deletes its copy of the key rather than store the old
key's backup again. Settings makes the same check before it shows the key, so
nobody is told to keep one that opens nothing; with no connection it shows the
key the phone holds. Until the new backup is stored, the phone that makes the key
keeps its old key and its backup as they were. **Turning backup off** deletes the row, the
sealed key with it, and the keychain copy, the `key_id` before the key, so a
phone stopped between the two doesn't say backup is on. The delete matches only
the `key_id` this phone holds, or those its own unanswered write was to replace.
When another phone has stored a backup since, that row stays, and backup turns
off on this phone only, which says so. The passkey stays, since it is also
for signing in. Deleting the person deletes the row with the profile.

## What is still open

1. **Checking a commit.** The server cannot read a commit, so it cannot check
   that a commit adds and removes the devices server membership names. Decide
   whether phones check each commit against the pending changes the server
   lists before applying it.
2. **Key package refill and lifetime.** When a phone uploads more, and how
   long a package lives (OpenMLS's default is 84 days). The server keeps claimed
   and unclaimed packages until their device goes. A phone that isn't opened, or
   is signed out, for longer than that after its last upload can't be added to a
   conversation started in the meantime.
3. **A conversation nobody can commit to.** If every device that holds a
   conversation's keys is gone, nobody can add the people who remain. Decide
   how such a conversation starts again.
4. **Padding.** Whether to pad messages so their exact length is hidden, and
   to what block size.
5. **Photo files nobody points to.** A file whose message was deleted stays
   stored unless the phone removes it; only its uploader can. Files go for
   certain when the uploader's account or the conversation is deleted.
6. **Push.** Decided: see "Pushes". Still open: hiding a muted conversation's
   push on the phone, which waits for Apple's notification filtering
   entitlement, and pushes on Android.
7. **Moving to OpenMLS 0.10** when it is released, before Messages ships
   rather than after. It brings a newer storage provider and SQLite.
8. **Removing a lost phone from another phone.** Only signing out on the
   phone itself, which removes it at once or after 90 days, or deleting the
   account, removes a device today ("Threat model").
