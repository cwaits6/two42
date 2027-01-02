# two42 for iPhone

The member app: Home, Calendar, Messages, Directory and Group for the groups a
member belongs to. It is an Expo (React Native) app that talks to the same
Supabase backend as the web app, signed in as the member, so row-level
security decides what it can read. Group settings, church admin and operator
pages stay on the web; the Group tab and the profile menu link out to them.

This folder is its own project with its own `package.json`. It is not part of
the web app's build: the root `tsconfig.json`, `eslint.config.mjs` and
`.vercelignore` all leave it out.

## Fixed values

These are shared with the backend and must not change:

| What | Value |
|---|---|
| Bundle ID and Android package | `app.two42.mobile` |
| URL scheme | `two42://` |
| Expo slug | `two42` |
| Password reset and email change redirect | `two42://auth/callback` |

The development variant changes three of them, so it installs as its own app
next to the TestFlight one: bundle ID `app.two42.mobile.dev`, scheme
`two42-dev://`, redirect `two42-dev://auth/callback`, named "two42 Dev". See
[Run it on your iPhone](#run-it-on-your-iphone).
| Push registration | `register_push_device(p_token, p_platform)`, `unregister_push_device(p_token)` |
| Notification choices | the member's own `notification_choices` row and three `email_*` columns on `profiles`, for the person; `messages` and `is_paused` on the phone's own `push_devices` row |
| Push tap data | `kind: "event_reminder"`, for a reminder, a request to answer or a notice that an event changed, with `groupId`, `eventId` and, for one date of a repeating event, `occurrence`; `kind: "announcement"` with `groupId`, `announcementId`; `kind: "serving"`, for a serving reminder or a team's open dates, with `groupId`, `teamId`; `kind: "supper_club"`, for a Supper club notice, with `groupId` |

## Environment

Set these in `mobile/.env.local` (git-ignored) for local runs, and as EAS
environment variables for builds:

| Variable | What |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | The Supabase API URL, e.g. `http://127.0.0.1:54321` for the local stack |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable (anon) key |
| `EXPO_PUBLIC_API_URL` | The web app's origin, e.g. `https://two42.io`; the Group tab and the profile menu open its pages, and Prayer reads and posts through it, since only the web app holds the prayer key |

`EXPO_PUBLIC_DEMO_MODE=1` switches to a fixture backend copied by hand from
`supabase/seed.sql`; a unit test fails when the two drift apart. It adds one
member the seed doesn't have, `riley.sampleton@example.test`, who has
first-time setup still to do; `.maestro/setup.yaml` signs in as them. It also
has a fourth group, Group D, which is open to join where the seed's three ask
for approval, and About pages for Group A and Group B. Only the
simulator checks in CI use it, and
`app.config.ts` refuses it in any EAS build.

`EXPO_PUBLIC_NO_KEYCHAIN=1` marks the unsigned iOS simulator builds (CI and
`npm run ios:check`), which have no keychain. Only there may the encryption
check report its secure storage step as unavailable; in any other build a
failed keychain write fails the check.

`EXPO_PUBLIC_NO_TOOLBAR_DRAW=1` makes every try to draw an Android toolbar
icon fail, so each toolbar button and menu shows the image of its icon that
ships in the app ([Icons](#icons)). It is for tests and local builds, to see
those images on the emulator; `app.config.ts` refuses it in any EAS build, so
no tester or store build can carry it. Set it when the Expo code server
starts for a development build, or when the APK is built.

The Expo project id (`@two42/two42`) is written in `app.config.ts`; it is not
a secret, and push tokens and every `eas` command read it from there.

## Checks

```bash
cd mobile
npm ci
npx tsc --noEmit
npx eslint . --max-warnings=0
npx jest
npx expo export --platform ios   # proves the bundle builds, no Mac tools needed
```

Data check against the local stack (read-only apart from one "I'm praying"
toggle it sets back). Prayer is read through the web app, so run its dev
server against the same stack and point `EXPO_PUBLIC_API_URL` at it:

```bash
LOCAL_SUPABASE_URL=http://127.0.0.1:54321 \
LOCAL_SUPABASE_KEY=<publishable key from npx supabase status> \
EXPO_PUBLIC_API_URL=http://localhost:<port> \
  npx jest -c jest.local.config.js
```

`.github/workflows/mobile.yml` runs the same checks on Linux on every pull
request, as the required check "Mobile type check, lint, tests and bundle". On
`main` they run for a change under `mobile/`, to the workflow itself, or
anywhere under the folders the app copies from or compares itself with:
`app/`, `components/`, `lib/` and `supabase/functions/_shared/`,
`supabase/seed.sql` and `.release-please-manifest.json`. A change to the web
folders alone starts no macOS job: only the Jest tests read them, and nothing
the simulator app is built from or its flows run does.

On every push to a pull request that changes something under `mobile/` (or
the workflow itself), it also runs a short simulator smoke test on macOS
runners: a Release build of the app for the iOS Simulator (see "Which build a
pull request gets") and the Maestro flows from `.maestro/` the change calls
for, on a standard iPhone (iPhone 17, or the closest the runner has).

- **One job or three.** Up to six flow runs go in one job, "Mobile iOS
  simulator flows". More than six are split into three jobs that run at once,
  "Mobile iOS simulator flows, part K of 3"; each restores the same saved app
  and runs its own share of the flows (see "Which flows run when").
- **One result.** "Mobile iOS simulator smoke test" is the check to read: it
  passes only when every simulator job passed, and is skipped when none ran.
- **Screenshots.** One job uploads the `mobile-screenshots` artifact, and each
  of three its own `mobile-screenshots-K`.

The same push also runs those flows on an Android emulator, on Linux
runners: "Mobile Android emulator app" makes the app once, and "Mobile Android
emulator flows" runs the flows, in one job or six. They have one result,
"Mobile Android emulator smoke test", and the `mobile-android-screenshots`
artifact, or `mobile-android-screenshots-K` for each of six (see "The Android
emulator job").

Each flow is stopped after 15 minutes and counted as failed. A newer push
cancels the run still going for the push before it. Adding the
`ios-screenshots` label starts a run too, even when the pull request changes
only web files. A push to such a pull request starts none until the label is
added again; one that changes the app needs no label. The label starts no
Android job. Neither smoke test is a required check.

### Patches to native source

`patch-package` applies the files in `patches/` after every `npm ci`. A patch
that changes a package's iPhone source (Swift, Objective-C or C++) needs that
package in `expo.autolinking.ios.buildFromSource` in `package.json`:

```json
"expo": { "autolinking": { "ios": { "buildFromSource": ["expo-contacts"] } } }
```

Without it the build links the ready-made framework the package ships, which
was compiled without the patch, so the app carries none of the change and
nothing else fails. Each entry is matched against the whole npm package name
or pod name.

`scripts/check-native-patches.js` fails the build when a patch is missed. It
reads which files each patch changes and whether a target of the package's
own pod in the generated `ios/Pods/Pods.xcodeproj` compiles them, so it needs
the iOS project and runs after `pod install`:

- on EAS, in `eas-build-post-install`, for an iPhone build;
- in the workflow's simulator job, after "Generate the iOS project";
- in `npm run ios:check` and `npm run ios:device`, after they generate the
  project;
- by hand, after `npx expo prebuild --platform ios`: `npm run patches:check`.

A bare `npx expo run:ios` does not run it. `scripts/nativePatches.test.js`
covers that on every pull request with no Mac: it fails when a patch changes a
package's iPhone source and `buildFromSource` does not name the package.

### Which build a pull request gets

The simulator job computes Expo's native fingerprint first: one hash of the
packages with native code, `app.config.ts`, its plugins and images. Its log
and the run's summary page then say which path it took, on a line starting
`build path:`.

- **Bundle swap.** The change touches only screens and other JavaScript, so
  the fingerprint is the one `main` last built. The job restores that `.app`,
  bundles this change's JavaScript the way the Release build does, and puts
  it in the app (`scripts/ios-swap-bundle.sh`). No CocoaPods, no Xcode build.
  The job fails if the app is left without a new bundle, and the tabs flow,
  which always runs, shows that the app still starts.
- **Full native build.** The change touches a package, `app.config.ts` or a
  plugin, so no saved `.app` matches. The job generates the iOS project and
  builds it as before, with ccache restored from `main`: ccache knows a
  compiled file by its contents, so it still hits after the project is
  generated afresh. The log prints ccache's hit counts after the build.

A pull request can restore only what was saved on `main` or on its own
branch, so `main` is where the caches come from:

- **A push to `main`** that touches the app runs the same job with no flows.
  It builds the app and saves the CocoaPods cache, the Xcode build cache, the
  ccache folder and the `.app`. When the `.app` for the fingerprint is
  already saved, which is every push that changes only JavaScript, it ends in
  a few minutes and saves nothing.
- **The full run** restores the `.app` the last push to `main` saved and
  swaps in the JavaScript, as a pull request does; it builds, and saves, only
  when none is saved. GitHub drops a cache nobody has used for seven days, and
  each full-run restore counts as a use.

Each cache has one entry per key: the `.app` and the ccache folder per
fingerprint, the other two per `package-lock.json` and `app.config.ts`. A pull
request with a change to the native code saves its `.app`, and a ccache folder
only when it found none to restore. It never saves the CocoaPods or Xcode
folder: those are about 2 GB together, and GitHub keeps 10 GB for the whole
repository and clears out the entry unused the longest. Each release changes
the fingerprint, because the version in `app.config.ts` is part of it, so the
first push after a release is a full build.

The saved `.app` is only as good as the fingerprint. When you change how the
job builds the app (the `xcodebuild` arguments in the workflow), raise
`SIM_APP_RECIPE` there so no `.app` built the old way is reused.

### Which flows run when

A macOS job starts only for one of these:

- **A pull request, or a push to `main`, that changes a file under `mobile/`
  or `.github/workflows/mobile.yml`.** A push to `main` that changes
  `.github/workflows/mobile-android-app.yml` counts too. The Linux job
  "Mobile app changes" lists the changed paths and decides (`APP_PATHS` in the
  workflow, checked by `scripts/paths-changed.test.sh`). A change to web files alone, or to
  `docs-site/`, starts no macOS job, and the smoke test is skipped, which
  counts as passing. So is a pull request whose phone changes can only reach
  Android (`scripts/iphone-paths.sh`). If the changed paths cannot be listed, or one of them
  has a character outside ASCII, the macOS job runs.
- **The `ios-screenshots` label** added to a pull request.
- **The full run**: nightly, by hand, and before a TestFlight build.

`.github/workflows/mobile-mls-binaries.yml` follows the same rule for the
encryption library: its macOS job builds the iOS library when the Rust crate,
`build-ios.sh`, the built files under `ios/Frameworks/`, the checksum scripts,
`checksums.txt` or the workflow changes, and a change to `build-android.sh` or
to the built Android files alone starts none.

Which flows a pull request's macOS job then runs depends on the paths it
changes. The flows run in groups. Three are built into `.maestro/run-devices.sh`:

| Group | Flow | Signed in as |
| --- | --- | --- |
| tabs | `tabs.yaml`: every tab, one event and the profile menu | a member |
| setup | `setup.yaml`: first-time setup | the member with setup still to do |
| reduce-transparency | `tabs.yaml` with Reduce Transparency on (nightly, or when named) | a member |

Every other group is a file in `.maestro/groups/`, named `NN-<group>.txt`:
`120-prayer.txt` is the prayer group. The number only sets the order the
groups run in. The comment at the top of each file says what the group
covers, and `ls .maestro/groups` lists them all. Each remaining line is one
of:

| Line | Meaning |
| --- | --- |
| `pr\|LABEL\|FLOW\|ROLE` | A run every kind of run makes |
| `full\|LABEL\|FLOW\|ROLE` | A run left to the full run |
| `largest\|LABEL\|FLOW\|ROLE` | A run every kind of run makes, at the largest text size, on both phones |
| `dark` | The full run repeats the group in dark mode |
| `helper\|FLOW` | A flow this group's flows run, which never runs alone |

`LABEL` names the run's screenshots after the screen shape, `FLOW` is a file
in `.maestro/`, and `ROLE` is `member`, `leader`, `admin` (the church admin),
or empty for a flow that needs no sign-in of its own.

#### Adding a flow group

A new group is new files only, so two branches that each add one do not
conflict; `run-devices.sh` and its test stay as they are.

1. The flow: `.maestro/<group>.yaml`.
2. The group: `.maestro/groups/NN-<group>.txt`, with a comment saying what it
   covers and one line per run. Mark the leader's run `pr` and the others
   `full`, unless only another role can see the screens. Take the next free
   ten for `NN`; two branches that pick the same number still merge, and
   those two groups then run in name order.
3. The paths that select it: `.maestro/paths/<group>.txt`, one
   `groups|pattern` line for each of the area's screens, routes, and data and
   demo files (see below).

```
# Share a request, search, Mark answered, and deleting a comment and a request.
full|prayer-member|prayer.yaml|member
pr|prayer-leader|prayer.yaml|leader
full|prayer-church-admin|prayer.yaml|admin
```

A flow can leave something on the simulator outside the app, where Maestro
cannot read it. Give it a script, `.maestro/checks/<flow>.sh`: `run-flow.sh`
runs it with the simulator's UDID after the flow passes, and a failing script
fails the flow. The script has the flow's name, and
`.maestro/run-flow.test.sh` fails when it has no flow of that name.

Check it with `.maestro/run-devices.sh --groups <group> --dry-run` and
`.maestro/run-devices.test.sh`, then run it: `npm run ios:check -- <group>`.

The new group runs on the Android emulator too, with no other step: the
Android job takes its runs from the same files. Run it there as well,
`npm run android:check -- <group>`, and see "Flows on both phones" for the
steps the two phones do differently.

**On a pull request**, the job runs only the groups the changed paths call
for, each once, at the default text size, in light mode. A group makes the
runs its file marks `pr`: most run only as a leader, and their member and
church admin runs wait for the nightly run; the tabs, setup and directory
flows run as a member, as always, and church-admin runs three times as the
church admin and once as a leader. A run its file marks `largest` is made at
the largest text size, for a change that must be seen there before it merges.
Otherwise Reduce Transparency, dark mode and the largest text size wait for
the nightly run too:

- The tabs group always runs.
- A change to one area's screens adds that area's group: Serving, Supper club
  and their Home cards add areas; About and Find a group add groups;
  Settings, Notifications, Send feedback and Delete my account add account;
  first-time setup adds setup; the Directory and the Household page add
  directory and roles; Calendar adds events and roles; Home, Give and
  Lessons add roles; Church admin's pages add church-admin, which runs as the
  church admin on a pull request too, since only a church admin sees them.
- The event files outside `src/screens/calendar/`, such as the event page and
  the reply, meeting and reminder rules, add events. Those that Home or the
  event page uses also add roles, since Home opens the event page, and those
  that Group settings uses also add group-settings. Their rows are in
  `.maestro/paths/events.txt`.
- A changed flow file adds the groups that run it, directly or through a
  flow that runs it: `prayer.yaml` adds prayer, `give.yaml` adds roles, and
  `open-tab.yaml`, which nearly every flow runs, adds nearly every group.
  `tabs.yaml` adds nothing, since the tab flow always runs.
- An area's own files in `src/data/` and `src/demo/` add that area's group:
  the prayer board, serving, Supper club, people, Group settings, event
  writes, account, links, announcements, Give and Lessons each have rows.
- The files every feature adds a member to — `src/data/backend.ts`,
  `src/data/supabaseBackend.ts`, `src/data/types.ts`, `src/demo/backend.ts`,
  `src/demo/types.ts`, `.maestro/run-devices.sh`, `.maestro/groups/` and
  `.maestro/paths/` —
  add whatever the rest of the change calls for, and every group when it calls
  for none, such as when only web files change with them. Type check, lint and
  the unit tests cover their other members on every push, and the screens that
  use a new member change in the same pull request. A change to one of their
  existing members that breaks another area's screen is caught by the nightly
  run.
- A file the pull request adds under `src/` but outside `src/app/` that the
  table doesn't name counts the same way: only what imports it can reach a
  screen, and that changes in the same pull request. The workflow passes the
  added paths with `--added`. A platform file (`.ios`, `.native`) is the
  exception: it replaces a module for importers that did not change.
- Every other shared path under `mobile/` runs every group but
  reduce-transparency: the theme, any `_layout.tsx`, `src/ui/`, a changed copy
  in `src/shared/`, the rest of `src/data/` and `src/demo/`, the rest of
  `.maestro/`, `package.json`, `package-lock.json` and `app.config.ts`. So does
  any other path under `mobile/` that the table doesn't name, including one
  with a character outside ASCII.
- `.github/workflows/mobile.yml` adds nothing, so a change to it runs the tab
  flow, which is enough to show the jobs still work.
- Any other file outside `mobile/` adds nothing, since the app's build doesn't
  read it: web pages, components, `lib/`, database files, tests and docs. The
  exceptions are `LICENSE` and `LICENSE-EXCEPTION.md`, which the app shows on
  its Open source licenses page and which add licenses.
- The files that build a saved contact, `src/screens/contactFromPerson.ts` and
  `src/screens/saveContact.ts`, add directory and contact-form. The
  contact-form group saves a contact through the system's new-contact form,
  and `.maestro/checks/contact-form.sh` then reads the birthday and the note
  from the simulator's address book. A patch under `patches/` and
  `package.json` run every group, so it runs for those too.
- Tests, Markdown files and `scripts/` under `mobile/` add nothing.
- `.maestro/run-android.sh`, `.maestro/android-holds.txt` and
  `.maestro/android-minutes.txt` add nothing either
  (`.maestro/paths/android.txt`): only the Android job reads them, and a change
  to them is not a change to a flow.

`npm run ios:check` with no group named chooses by the same table with one
difference (`--touched`): a shared path under `src/` that would run every group
adds whatever the rest of the change calls for, or roles, directory and events
when it calls for none. `package.json`, `app.config.ts`, `patches/` and the
rest outside `src/` still run every group, and so does a screen, route or
platform file the table doesn't name. The maintainer's Mac runs every group on
`main` each night (`npm run ios:check -- all`), which covers the screens this
leaves out. That run is a leader's, on one iPhone, in light mode; the other
roles, sizes and dark mode stay with GitHub's nightly run.

A change that can only reach Android runs no iPhone flow, here or on a pull
request: `scripts/iphone-paths.sh` drops the paths nothing on the iPhone
reads, and with none left `npm run ios:check` passes without a simulator.
Beside a shared file, an Android file adds no iPhone flow. Naming a group
always runs it.

The `ios-screenshots` label on a pull request that changes only web files
therefore runs the tabs flow only, plus licenses when one of the two license
files changes.

The rows are `path_table` at the top of `.maestro/run-devices.sh`, then the
files in `.maestro/paths/`, in name order; the first row that matches a path
wins. To see what a change would run, list its paths in a file and ask for a
dry run, which needs no Simulator:

```sh
printf '%s\n' mobile/src/screens/serving/ServingView.tsx > /tmp/paths
.maestro/run-devices.sh --changed /tmp/paths --dry-run
```

`.maestro/run-devices.test.sh` pins the choices and runs with the other
checks on every pull request; `.maestro/test-changes/` holds the changed
paths of real feature pull requests it checks. It pins them against a copy
of the folder holding a fixed set of groups, so a new group changes none of
its lists. When you add a flow file, name it in a group file (see "Adding a
flow group"): the flow file then selects that group with no row. Until then
the new file still runs, by itself as a member, whenever every group runs,
and the test fails. Give the new screens and the area's data and demo files
rows in a file of your area's own under `.maestro/paths/`, one
`groups|pattern` line each, in the table's form; blank lines and lines
starting with `#` are skipped.

**A pull request's flows in three jobs.** A change to shared controls, the
theme or navigation selects every group: 23 flow runs today, more than an
hour one after another on one simulator. The workflow asks
`run-devices.sh --parts 3` how many jobs the selection is worth: more than
six flow runs are worth three, and six or fewer run as one job, since each
job spends about ten minutes getting ready before its first flow. Each of the
three then runs `--shard K/3` with the same changed paths. The parts are cut
in order and are about the same size, and together they are exactly the
selected flows, each run once; `run-devices.test.sh` checks that. To see one:

```sh
.maestro/run-devices.sh --changed /tmp/paths --parts 3
.maestro/run-devices.sh --changed /tmp/paths --shard 2/3 --dry-run
```

**The full run**, nightly on `main`, when run by hand from the Actions tab,
and before each TestFlight build, covers every screen shape, in five parts
on up to four macOS runners at once (one is left for pull requests): an
iPhone SE (or the smallest current iPhone), a standard
iPhone, a Pro Max, the widest iPhone the runner offers, and a 13-inch iPad.
Every shape runs the tabs and setup groups at the default and the largest
accessibility text size. The standard iPhone also runs every other group,
and then the tabs group and each group whose file says `dark` again in dark
mode (their screenshots end in `-dark`). Every group runs as each of its roles. Dark mode, the largest text size and
the member and church admin runs of the multi-role groups are checked only on
these runs, so run the
job by hand for a change that could differ in any of them.

`run-devices.sh --all --shard K/N` picks part K of N, so the five parts
together are exactly the full run: the iPhone SE, Pro Max, widest iPhone and iPad go
whole to parts 1 to 4 in turn, and the standard iPhone's runs are cut in
order so each part takes about as long, counting a simulator's first boot as
three flow runs. Part 5 takes the rest of them, dark mode and Reduce
Transparency included, so a new flow always lands in a part. Each part has
about 14 flow runs and a limit of 150 minutes, and uploads its own
`mobile-screenshots-K` artifact. To see a part's runs:

```sh
.maestro/run-devices.sh --shard 2/5 --dry-run
```

### The Android emulator job

"Mobile Android emulator flows" runs the same flows on a Pixel 8 emulator
(1080 × 2400 at 420 dpi, Android 13), on a Linux runner. It installs the same
demo app, with the same demo data and no database, and takes no macOS runner.
`.maestro/run-android.sh` makes the emulator, runs the flows and deletes it.

- **Which flows.** The ones the iPhone job runs for the same change.
  `run-android.sh` asks `run-devices.sh` for its list with the same changed
  paths, so the path table, the group files and the roles are written once.
  Each group makes its `pr` runs, once, at the default text size, in light
  mode: church-admin three times as the church admin and once as a leader, as
  on the iPhone. A `largest` run is made at twice the default text size, the
  most newer Android versions offer.
- **One job or six.** Flows that take 25 minutes or less run in one job; more
  are cut into six parts, or one for each flow run when there are fewer than
  six (`run-android.sh --parts 6`). `run-android.sh --shard K/6` cuts them by
  the seconds in `.maestro/android-minutes.txt`: the longest run first, each to
  the part with the least so far. Together the parts are exactly the flows,
  each run once; `run-android.test.sh` checks that. To see a part:
  `.maestro/run-android.sh --shard 2/6 --dry-run`.
- **How long each run takes.** `android-minutes.txt` has one `LABEL|SECONDS`
  line per run, measured in CI. A run with no line counts as 180 seconds, so a
  new flow group needs none. When the parts' times drift apart, copy newer
  ones: the job's log and `devices.txt` say `pixel-8-LABEL: N seconds` after
  each run.
- **What it leaves out.** `.maestro/android-holds.txt` is the one list, and
  the job prints it first on every run:
  - `skip|FLOW.yaml|ID|reason` — steps of a flow that run on the iPhone only,
    because the Android app does not have what they check. Today those are
    the address suggestions in the event form and **Print** in the Directory.
    The steps sit in a `platform: iOS` block under a
    `# android-skip: ID` line; the rest of the flow runs.
  - `hold|GROUP|reason` — a group that does not run on Android, because a
    screen it checks is wrong there and the fix is more than a test label.
    No group is held today, and the tabs and setup groups can never be.

  Each reason is one sentence. A line with no reason, a held group or a flow
  that does not exist, a skip with no marker and a marker with no skip each
  stop the run before the emulator starts; `.maestro/run-android.test.sh`
  checks that with the other checks. The Reduce Transparency run sets an
  iPhone setting and never runs on Android.
- **Taking a group off the list.** The pull request that fixes the screen
  deletes the group's `hold` line and makes its flow pass:
  `npm run android:check -- <group>`. A pull request that changes only
  `android-holds.txt` runs the tabs flow alone in CI, so the local check is
  the proof.
- **What a flow leaves outside the app** is checked on Android by
  `.maestro/checks/android/<flow>.sh`, run with the emulator's serial and the
  time the flow started, as `.maestro/checks/<flow>.sh` is on the iPhone.
  `contact-form.sh` reads the saved contacts from the emulator's own contacts,
  and `links.sh` checks which `https` links open the app, opens two of them,
  and checks that the app reopened later does not follow its old link again.
  A new one needs its row in `.maestro/paths/android.txt`.
- **Which build.** One job, "Mobile Android emulator app"
  (`.github/workflows/mobile-android-app.yml`), makes the APK, and every flow
  job of the run installs that one. Each flow job's log and summary say how it
  was made, on the line starting `build path:`.
  - **Bundle swap.** An APK is saved for this change's native code, so the job
    replaces only its JavaScript (`scripts/android-swap-bundle.sh`) and signs
    it again with the debug key.
  - **Full native build.** None is saved, so Gradle builds one, once for the
    run. A pull request saves it for its own later pushes only.

  A saved APK is kept under the Android native fingerprint and the images the
  JavaScript requires. Those images are compiled into the APK and cannot be
  swapped, so a change to one is a full build too. A push to `main` that
  changes the phone app starts the same workflow, which saves the APK when
  `main` does not have it yet, without waiting for a Mac or the nightly run.
  Raise `recipe` in `scripts/android-demo-app.sh` when the Gradle arguments
  change.

It is not a required check: a pull request can merge while "Mobile Android
emulator smoke test" is red. Fix a failure that ran and failed before the
merge all the same. The check is skipped, which counts as passing, when the
change touches no phone app path.

#### Flows on both phones

One flow file runs on both phones. Where Android does a step differently,
the flow holds a `runFlow` block with `when: platform: Android` beside the
iPhone's own in `when: platform: iOS`, so the iPhone still runs its steps as
written. The helpers in `.maestro/steps/` hold the differences most flows
meet:

| Helper | iPhone | Android |
| --- | --- | --- |
| `steps/back.yaml` | The top bar's `BackButton` | The toolbar's "Navigate up" button |
| `steps/back-to-tab.yaml` | Back until a tab's first screen | The same |
| `steps/open-switcher.yaml` | The group chip | The menu button, then the drawer's switcher |
| `steps/wait-for-tab.yaml` | Waits for the group chip | Waits for the menu button |
| `steps/sign-in-again.yaml` | Signs in after a sign-out, without a restart | The same |
| `steps/keyboard-open.yaml` | Waits for the keyboard's return key | Waits until a key of the keyboard is on the screen |
| `steps/keyboard-closed.yaml` | Waits until the return key is gone | Waits until no key of the keyboard is on the screen |

For a new step on Android: wait for the control itself with
`extendedWaitUntil`, never for a fixed time; scroll a control clear of the
top bar, the bottom bar, the floating Add button and the keyboard before
tapping it; and match no text the system draws, which differs between
Android versions. A system dialog's buttons have the ids `android:id/button1`
(the confirming one), `button2` and `button3`. The app's own dialog, from
`showDialog`, has `dialog-button-0`, `dialog-button-1` and so on instead, in
the order the page gives its buttons.

A file shared on Android is proven by saving it. `steps/save-shared-file.yaml`
picks Material Files, an open-source file app, in the share sheet and saves
the file to the emulator's Downloads; the flow's script in `checks/android/`
then runs `open-saved-file.sh`, which reads the saved file and opens it in
that app. `run-android.sh` installs the app only when a chosen flow uses the
step. `android-file-app.sh` names its version and SHA-256 and keeps the
download in `~/.cache/two42-android-file-app`.

### When each run happens

| Run | When | What it does |
| --- | --- | --- |
| Smoke test | Every push to a pull request that changes the app | The flows the change calls for, one iPhone, in one job or three at once; not required to merge, and it keeps going after the pull request merges |
| Android smoke test | Every push to a pull request that changes the app | The same flows on a Pixel 8 emulator, less what `android-holds.txt` lists, in one job or six at once; not required to merge |
| Cache build | A push to `main` that changes the app | Builds and saves the iPhone caches; runs no flows |
| Android app build | A push to `main` that changes `mobile/` or its workflow | Saves the APK pull requests reuse, when `main` does not have it yet; runs no flows |
| Full run | Nightly (`17 6 * * *` UTC), by hand, and before each TestFlight build | Tabs and setup on every shape, every flow on the standard iPhone, in five parts |
| Android nightly run | Nightly with the full run, and by hand; never before a TestFlight build | Every flow group on the Pixel 8 emulator, each as its pull request runs, in six parts |
| Watch | Every four hours (`41 */4 * * *` UTC) | Looks over recent runs and reports the ones below |

The `ios-screenshots` label starts no Android job, and a TestFlight build
never waits on one.

GitHub starts this repository's scheduled runs late, often by many hours, and
can skip one. A run waiting for a macOS runner is not stuck: GitHub sometimes
has none free for hours, and a part's time limit starts only when it gets one.

A Mac job GitHub cancels before its first step ran, because no runner took
it, is run again automatically by `.github/workflows/mac-job-retry.yml`
(`scripts/sim-run-retry.sh`), up to three attempts a run. If the third
attempt still gets no Mac, it is reported on the simulator run issue below.
A job that ran and failed is never run again automatically, with one
exception: a failed Android job goes along when the only other jobs to run
again are such Mac jobs, and the retry's log names it.

A published release builds for TestFlight only after a full run of the
release commit has passed, every part and the checks job.
`mobile-testflight.yml` first looks for one (a nightly or by-hand run of that
commit, or an earlier TestFlight run's); with none, it starts the full run
itself and builds only if that run passes.

### When one fails

Every problem goes to one open issue, "An iPhone simulator run failed or never
started", assigned to the repository owner: a comment when it is open, a new
issue when it is not. It is reported, it blocks nothing but a TestFlight
build, and each run is reported once. It gets:

- a full run that failed, timed out or was cancelled, once every part has
  ended, naming the parts (`scripts/sim-run-report.sh`);
- from the watch (`scripts/sim-run-watch.sh`): a run on `main` GitHub created
  but never gave a job, a full run with a part still waiting for a Mac after
  four hours or unfinished after ten, no scheduled full run in 36 hours, and
  a merged pull request whose simulator run on its merged commit failed.

An Android emulator job that fails is filed nowhere: the issue is the
iPhone simulator's, and both scripts leave the Android jobs out. Read a
failed Android job on its run page; its `mobile-android-screenshots`
artifact, or `mobile-android-screenshots-K` for a part, has the screens up to
the failure, Maestro's output and `devices.txt`.

The watch reads only the Mobile workflow's runs. A full run that a TestFlight
build starts reports its own failures, but one GitHub never starts, or leaves
waiting for hours, is not noticed: open the release's TestFlight run if no
build appears.

What to do:

1. Open the run from the issue. Each part's log names the flows that failed
   and why; its `mobile-screenshots-K` artifact has the screens. A pull
   request's smoke test names its artifacts the same way when it ran in three
   jobs, and `mobile-screenshots` when it ran in one.
2. A flow that failed on a real change: fix it in a pull request, and run
   `npm run ios:check -- <groups>` on a Mac first.
3. A part that timed out or was cancelled: **Re-run failed jobs** on the run
   page runs only those parts again, and on a pull request the smoke test's
   one result with them. A part still waiting for a Mac has not
   failed, and its time limit has not started, so let it wait; to give up on
   it, cancel the run, then use **Re-run failed jobs** once it has ended,
   which runs the cancelled parts again. A run with no jobs at
   all can't be re-run; cancel it (`gh run cancel <id>`, or
   `gh api -X POST repos/cwaits6/two42/actions/runs/<id>/force-cancel` when
   that does nothing) and start a new one.
4. To start a full run by hand: Actions › Mobile › Run workflow on `main`,
   or `gh workflow run mobile.yml --ref main`. Tick "watch" to run only the
   watch, and "dry run" to print the issue updates instead of making them.
5. Close the issue once the runs pass again; the next problem opens a new one.

A TestFlight build stopped by a failed full run sends nothing. Once the
failure is understood, either fix it and cut a new release, or send the
build anyway: Actions › Mobile TestFlight › Run workflow on the release tag
with "skip simulator" ticked
(`gh workflow run mobile-testflight.yml --ref <tag> -f skip_simulator=true`).

When GitHub has no Mac for the full run, run `npm run ios:check -- all` on a
Mac, checked out at the release tag, and skip the simulator only after it
passes. Most phone changes merge without a simulator check until the app is in
the App Store (`AGENTS.md`), so this run is what stands between them and
TestFlight.

## Check it on the Simulator before pushing

`npm run ios:check` runs the pull request's smoke test on this Mac: the tab
flow and the flow groups you name, once each, as a leader, at the default
text size in light mode, on a fresh standard iPhone simulator it creates and
deletes again.

```bash
cd mobile
npm run ios:check -- account          # the tab flow and the account group
npm run ios:check -- areas people     # several groups
npm run ios:check -- all              # every group, as a pull request runs them
npm run ios:check                     # the groups this branch's changes call for
```

The group names are `setup`, `reduce-transparency` and the files in
`.maestro/groups/` (see "Which flows run when"); an unknown name stops it
before anything is built. With no name, it lists the paths this branch changes
against `origin/main`, committed or not, and lets `run-devices.sh` choose from
them, so fetch `origin/main` first. A shared file under `src/` does not add
every group here, as it does on a pull request.

It builds the demo app once per native fingerprint, as CI does, and keeps the
`.app` in `~/.cache/two42-ios-check/`, shared by every worktree. When the
saved app matches, it copies it and swaps in this checkout's JavaScript
(`scripts/ios-swap-bundle.sh`); otherwise it generates the iOS project and
makes a Release simulator build, which takes a while the first time. A change
to a package with native code, `app.config.ts` or the `scripts` in
`package.json` changes the fingerprint. At the end it prints the build path,
the minutes each step took, the flows it ran, and the result; put those in
the pull request's description. Screenshots and Maestro's output land in
`build/ios-check/run`.

One phone check runs at a time on a Mac, counted across every worktree, and
`npm run android:check` takes the same turn: two builds and two devices slow
each other, and a slow device is what makes a flow fail. A second check
stops at once with "Another phone check is running. Wait for it to finish, or
set how long to wait in line." Set `IOS_CHECK_WAIT=<seconds>` to wait in line
that long; a wait that runs out stops with "Another phone check is still
running after N minutes. Run this again when it finishes." Stopping a check,
by Ctrl+C or by its process id, stops everything it started, and the turn is
free once that has ended (`scripts/phone-check-turn.sh`).

It needs:

- Xcode, the full app. The script sets `DEVELOPER_DIR` to
  `/Applications/Xcode.app/Contents/Developer` unless it is already set.
- Java 21: `brew install openjdk@21`. The script points `JAVA_HOME` at it
  unless it is already set.
- `jq`: `brew install jq`.

It downloads Maestro 2.13.0 once into `~/.cache/two42-maestro` and checks its
SHA-256.

## Check it on the Android emulator before pushing

`npm run android:check` is the Android form of `npm run ios:check`: the pull
request's Android smoke test on this Mac. It runs the tab flow and the flow
groups you name, each as its pull request runs, at the default text size
(unless the group marks a run `largest`) in light mode, on a new Pixel 8 emulator that it makes and deletes again. It
never uses or changes an emulator made in Android Studio, and it never
touches the local database.

```bash
cd mobile
npm run android:check -- account          # the tab flow and the account group
npm run android:check -- areas people     # several groups
npm run android:check -- all              # every group, as a pull request runs them
npm run android:check                     # the groups this branch's changes call for
npm run android:check -- --small events   # the same, on a small phone
```

`--small` makes the emulator Android Studio's Small Phone, 360 × 640 dp. Use
it for a page whose layout a narrow screen can break; CI runs the Pixel 8
only. Its screenshots start with `small-phone-` and land in
`build/android-check-small/run`, so the Pixel 8's stay.

The group names are `ios:check`'s; an unknown name stops it before anything is
built. With no name, the changed paths choose the groups as on a pull request,
so a shared file under `src/` can add every group. A group `.maestro/android-holds.txt` holds
is named in the output and not run.

It builds the demo APK once per native fingerprint and set of images and keeps
it in `~/.cache/two42-android-check/`, shared by every worktree. When the saved
APK matches, it copies it and swaps in this checkout's JavaScript
(`scripts/android-swap-bundle.sh`); otherwise it generates the Android project
and builds a release APK with Gradle, signed with the debug key, for this Mac's
emulator only. At the end it prints the build path, the minutes each step took,
the flows it ran, the result and the screenshot folder; put those in the pull
request's description. Screenshots and Maestro's output land in
`build/android-check/run`. It leaves no emulator running when it passes, fails
or is stopped, and stops one that a killed check left behind when it next
starts.

It takes the same turn as `ios:check` (see above), with one difference: it
waits in line by default, up to 60 minutes. `ANDROID_CHECK_WAIT=<seconds>`
sets another wait, and `ANDROID_CHECK_WAIT=0` stops at once when another
check is running.

It needs, and says which is missing before it builds anything:

- The Android SDK, with its emulator, platform tools and build tools.
  `ANDROID_HOME` is `~/Library/Android/sdk` unless it is already set.
- A JDK 17 or newer. `JAVA_HOME` is Android Studio's own,
  `/Applications/Android Studio.app/Contents/jbr/Contents/Home`, unless it is
  already set.
- The emulator system image the flows run on. The check installs nothing;
  add it in Android Studio's SDK Manager (Android 13, "Google APIs ARM 64
  v8a System Image"), or with the SDK's command-line tools:

  ```bash
  sdkmanager "$(.maestro/run-android.sh --image)"   # system-images;android-33;google_apis;arm64-v8a
  ```

It downloads Maestro 2.13.0 once into `~/.cache/two42-maestro` and checks its
SHA-256, as `ios:check` does.

## Run it on the Simulator

Needs Xcode (the full app, not only the command line tools) and its iOS
Simulator.

```bash
cd mobile
npm ci
npx expo run:ios
```

Sign in as a seeded member, for example `henry.mockingham@example.test` with
the seed password `password123`.

To try a notification tap on the Simulator, save this as `push.json` and run
`xcrun simctl push booted app.two42.mobile push.json`, then tap the banner.
The app reads a notification's data from `body`, where Expo's push service
puts it:

```json
{ "aps": { "alert": "Weekly Group Meeting tomorrow" },
  "body": { "kind": "event_reminder",
            "groupId": "<Group A id>", "eventId": "e0000000-0000-0000-0000-000000000001" } }
```

Use `"kind": "announcement"` with `"announcementId"` for an announcement. Use
`"kind": "serving"` with `"teamId"` for a team's Serving page, and
`"kind": "supper_club"` with only `"groupId"` for the Supper club page.

## Run it on your iPhone

```bash
cd mobile
npm run ios:device
```

This builds with `EXPO_PUBLIC_APP_VARIANT=development` and installs "two42 Dev"
on the iPhone plugged into the Mac. It has its own bundle ID, so it sits next
to the TestFlight app instead of replacing it. Xcode signs it with your Apple
developer team the first time. When the `ios` folder is missing, has no pods
or was generated for the other variant (by `npm run ios:check`, say), the
script regenerates it first, which adds a minute or two. Extra arguments go to
`expo run:ios`, for example `npm run ios:device -- --configuration Release`.

Two things differ from the TestFlight app:

- **Sign-in links**: add `two42-dev://auth/callback` to the allowed redirect
  URLs of whichever Supabase project the build points at, or password reset
  and email change links cannot open it.
- **Push notifications**: EAS holds push credentials only for
  `app.two42.mobile`. Notifications reach the dev app only after it gets its
  own push credentials.

### Against a local database

```bash
cd mobile
npm run phone:dev -- up
```

This runs everything "two42 Dev" needs on the Mac, so the phone can try a
branch, including its migrations, without touching production:

- **A throwaway Supabase stack** (`two42-phone-tmp`, API on `:56721`), built
  from the checkout's migrations and seed. It is separate from the shared local
  stack, which it never touches. On each `up`, new migrations from the checkout
  are applied. If the database holds migrations the checkout doesn't (another
  branch's) or one fails, it stops and asks for `--fresh`, which rebuilds the
  database from scratch and erases anything made on the phone.
- **The web app** on `:3100`, with throwaway prayer keys and email sending off.
  Prayer, photos and web pages go through it.
- **The Expo code server** on `:8081`.
- **`mobile/.env.local`** for the checkout, pointing at the Mac's Wi-Fi address.
  If that file was yours rather than the script's, it is kept as
  `mobile/.env.local.bak` first.

Inside herdr the two servers open in a "two42 dev" tab in the current
workspace; elsewhere they run in the background, logging to
`mobile/.phone-dev/logs`. A server already running from the same checkout is
left alone; one running from another checkout stops the script.

Then open "two42 Dev", connect to the address it prints, and sign in as a
seeded member, for example `henry.mockingham@example.test` / `password123`.
The phone and the Mac must be on the same network.

| Command | What it does |
|---|---|
| `npm run phone:dev -- up --checkout <worktree>` | Serves another checkout or worktree, for example a pull request's |
| `npm run phone:dev -- up --fresh` | Rebuilds the throwaway database first |
| `npm run phone:dev -- status` | Shows what's running, and from which checkout |
| `npm run phone:dev -- down` | Stops both servers; add `--db` to stop the database too |

Saved state (the database config, prayer keys and logs) lives in the main
checkout's `mobile/.phone-dev/`, shared by every worktree and git-ignored.

## Passkeys

`modules/two42-credentials/` makes and uses passkeys with each phone's own
sheet: AuthenticationServices on iPhone, Credential Manager on Android. Its
[README](modules/two42-credentials/README.md) says what each function gives back.

A passkey belongs to the web app's host, so none can be made against a local
stack: the phone asks that host whether it knows the app, which `localhost` and
a Wi-Fi address can't answer. The button and the offer stay hidden there unless
the stack has passkeys on. Trying a real one needs a signed build that talks to
a host whose passkeys are on ("Turn on passkeys" on the
[iPhone app](../docs-site/content/docs/run/iphone-app.mdx) page).

The demo build has passkeys of its own, in memory, with no system sheet, since a
simulator has no password app. It offers one to Ivy Stubbins only
(`src/demo/passkeys.ts`), so every other flow signs in with a password and goes
straight on. The `passkeys` flow group signs in as Ivy.

## Run it on the Android emulator

Needs Android Studio, with one emulator made in its Device Manager and a JDK
17 (Android Studio's own works). Make it a Pixel 8 (1080 × 2400, 420 dpi), the
phone the Android screens are checked on. Nothing here uses EAS or a Google account.

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"

"$ANDROID_HOME/emulator/emulator" -list-avds          # the emulators on this Mac
"$ANDROID_HOME/emulator/emulator" -avd <name> &       # start one

cd mobile
npm ci
EXPO_PUBLIC_APP_VARIANT=development npx expo run:android
```

This generates the git-ignored `android` folder, builds the development
variant and installs "two42 Dev" (`app.two42.mobile.dev`) on the running
emulator. The first build takes about half an hour: Gradle downloads the build
tools, NDK and CMake that React Native pins into the Android SDK. Later builds
take a few minutes.

`expo run:android` reuses an `android` folder that already exists, and that
folder carries the variant it was made for. After building the APK below,
regenerate it before running the development variant again:

```bash
EXPO_PUBLIC_APP_VARIANT=development npx expo prebuild --platform android --clean
```

To run it against a local database, start the servers as in
[Against a local database](#against-a-local-database), then open the app at the
address `phone:dev` prints:

```bash
npm run phone:dev -- up
"$ANDROID_HOME/platform-tools/adb" shell am start -a android.intent.action.VIEW \
  -d "two42-dev://expo-development-client/?url=http%3A%2F%2F<address>%3A8081" app.two42.mobile.dev
```

The emulator reaches the Mac at its Wi-Fi address, the same one an iPhone
uses, so `mobile/.env.local` needs no change. Sign in as
`henry.mockingham@example.test` / `password123`.

Not on Android yet: push notifications (the build carries no Firebase
project).

A new emulator has no calendar until one is added, so there **Add to
calendar** answers "Couldn't open your calendar". When no app on it opens a
calendar link, **Subscribe** stays open with **Copy link** and **Share link**.

### Links on Android

A two42 link in an email or a text opens the app, as on iPhone, once Android
has verified that the web app's host names it. The links the app opens are
listed in three places, which change together:

- `app/.well-known/apple-app-site-association/route.ts` in the web app, for
  the iPhone;
- `androidLinkFilters` in `app.config.ts`, for Android;
- `src/shared/links.ts`, which picks the screen on both.

Android checks the host's `/.well-known/assetlinks.json` when the app is
installed. The web app serves it from `ANDROID_CERT_FINGERPRINTS`, the SHA-256
fingerprints of the keys that sign the app: the Play App Signing key, in Play
Console under App integrity, and the upload key, which
`npx eas-cli@latest credentials -p android` prints. Only `app.two42.mobile` is
listed. Until the Play App Signing key is in the variable, links open the
browser for an app installed from Google Play. The development variant is
signed with Android's public debug key, so its links never verify, and neither
do those of an APK built on a Mac. Turn them on by hand to try one:

```bash
adb="$ANDROID_HOME/platform-tools/adb"
"$adb" shell pm set-app-links-user-selection --user 0 --package app.two42.mobile true app.two42.io
"$adb" shell am start -a android.intent.action.VIEW -d "https://app.two42.io/join/<token>"
"$adb" shell pm get-app-links --user 0 app.two42.mobile     # what is on, and what is verified
```

Name the host of the build's own `EXPO_PUBLIC_API_URL`. A build that talks to
a plain `http` address, such as a local server, claims no links.

Android gives a closed app reopened from Recents, or after its process was
ended, the link that first opened it. `plugins/withLinksOpenedOnce.js` makes
`MainActivity` drop it, so an emailed answer is never saved over a newer one.

### The Android frame

On Android the app moves around the Material way, while the iPhone keeps its
own. The bottom bar shows the same tabs as the iPhone's, four or five as
Messages is off or on; a menu button at the top left of each tab opens a
drawer with the group switcher and the group's pages, in the Group tab's
order; and each page with an Add in the iPhone's top bar has a floating Add
button at the bottom right instead, with the same words and the same action.
A top bar button that has words and no icon, such as Save, Edit or Cancel, is a
Material text button with the iPhone's words, on in the same cases; the
library draws none on Android, so `patches/` has a patch to `expo-router` that
does. The quieter actions the iPhone keeps under More in a tab's top bar are
under a More button there too, as the choices of a sheet from the bottom.
A page ends where the keyboard starts and keeps clear of the phone's own bars
and a camera cutout (`src/ui/KeyboardSpace.android.tsx`), and the field being
typed in is scrolled into view. A page that is not a `Screen`, with a few words
in the middle, takes `src/ui/PageBody.android.tsx`, which scrolls when large
text needs it. At the top of a page with a word button on the left, such as
**Cancel**, the title is `src/ui/BarTitle.tsx`: the router's own would grow with
the phone's text and be cut off between the buttons. A form with a word button
on each side puts `src/ui/FormTitle.android.tsx` first on its page: it draws
that title, and from 1.35 times the text size, where the buttons grow into it,
a heading on the page instead. A file is shared with `src/ui/shareFile.android.ts`, because
React Native's own share sheet leaves a file out on Android.
The system Back closes an open sheet, menu or dialog first, then goes back one
screen; from another tab's first screen it goes to Home, and from Home's it
leaves the app. A form whose **Cancel** asks about unsaved changes gives the
same answer to Back with `src/ui/useFormBack.ts`, which also holds Back while
the form saves. The predictive Back opt-in
(`android.predictiveBackGestureEnabled`) stays off: with it on, Back never
reached the app on the emulator and left the app from any screen.

| Part | Files |
|---|---|
| Bottom bar colors | `src/ui/tabBar.android.ts` (the iPhone's `tabBar.ts` adds nothing) |
| Drawer | `src/member/GroupDrawer.android.tsx`, its pages in `src/member/groupPages.ts` |
| Top bar of a tab | `src/screens/TabHeader.android.tsx` |
| Floating Add button | `src/ui/AddFab.android.tsx`, placed by a `Platform.OS === "android"` branch beside each iPhone Add |
| Material color roles | `src/ui/material.ts`; `composeColors` there gives them to a Jetpack Compose control |

Most pages of a group's tabs are still light in both modes on Android, since
they draw with `colors` from `src/theme/tokens.ts`. A page that draws with
`useColors()`, and so does every control on it, is named in
`src/member/modePages.tsx`, which gives it the mode's colors and ground.

TalkBack does not reliably read a live region that appears together with its
words, so a notice or a failed save is announced through `src/ui/readOut.ts`.

The Group tab lists its rows itself, so a page added to it is added to
`groupPages.ts` too.

Four controls have an Android file beside the iPhone one in `src/ui/`. The
first three are Material 3 controls from `@expo/ui`, each in its own `Host` with
the app's colors:

| Control | iPhone | Android |
|---|---|---|
| `actionSheet` | A list of choices from the bottom of the screen | A sheet from the bottom with every choice and **Cancel**. `showActionSheet` asks for it and `ActionSheetHost`, mounted once in the root layout, draws it in a `MaterialSheet`. `selectedIndex` marks the choice in use, for a list that sets a value |
| `DatePicker` | The system picker, in the form | A button showing the value; a tap opens a date dialog, then a time dialog, and the form gets the value after the last one, so Cancel in either keeps the old one |
| `dialog` | `Alert.alert`, with the same arguments | A dialog in the app's colors with the same words and buttons. `showDialog` asks for it and `DialogHost`, mounted once in the root layout, draws it. Back and a tap outside close it and run no button, unless `{ cancelable: false }` is passed. A question still waiting for its answer is not asked a second time |
| `ColorPickerField` | The system color well | Eight preset colors, a plain stand-in for now |

### Build an APK

```bash
cd mobile
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
"$ANDROID_HOME/platform-tools/adb" install -r app/build/outputs/apk/release/app-release.apk
```

This is the release app (`app.two42.mobile`) with the code bundled in, signed
with the debug key, so it is for the emulator only; dragging the `.apk` onto
the emulator window installs it too. It talks to whatever
`mobile/.env.local` named when it was built, and a release build refuses plain
`http`, so it cannot reach the local servers: point it at staging to sign in.

The APK that goes to testers comes from EAS, which signs it with the app's
own key and the `preview` environment's values:

```bash
npx eas-cli@latest build --platform android --profile preview
```

`preview` and `development` build an APK, `production` an app bundle for the
store (`eas.json`). EAS keeps the Android build number, as it does the
iPhone's (`appVersionSource: "remote"`), so `app.config.ts` holds none.

## Device permissions

The app asks for each of these only when the member uses the feature, and each
has its own sentence in `app.config.ts`:

| Permission | Asked when | Used for |
|---|---|---|
| Calendar (add only) | **Add to calendar** on an event or a supper | Opening the system's new-event form |
| Contacts | Never: the system's new-contact form, opened by **Save to my phone contacts** on a Directory entry, needs no access | The sentence is required because the app includes the Contacts module |
| Photos | **Change photo** on the profile form | Choosing a profile photo |

On Android the app declares only the calendar permissions (Android has no
add-only one, so it asks to read and write), notifications, vibration and
network access, plus the push service's receive and wake lock permissions,
which Firebase Messaging adds and which ask the member nothing. Photos and contacts go through the system's own picker and
form, which need none. `android.blockedPermissions` in `app.config.ts` removes
what the native modules would otherwise add: camera, microphone, contacts,
storage, start at boot, drawing over other apps and fingerprint. The
notifications module also declares the launcher badge permissions, which ask
the member nothing.

Adding a permission changes the native project, so it needs a new build, not
an over-the-air update.

## Photos

People's photos are stored in private buckets. The app signs each stored photo
value as the member, so the storage policies only ever give it a link for a
photo in the member's own church, and keeps each link until shortly before it
expires. Initials show while a photo loads and whenever it can't be shown.
The seed has no photos. The demo backend gives most of its people one of two
bundled pictures (`assets/demo/`) and leaves the rest their initials, so the
simulator checks show both in the header and in lists.

## Open source licenses

Profile › Open source licenses shows two42's license and the open source
packages the generator below reads, each with its full notice. Android Gradle
dependencies are not read yet, so their notices are not on the page. The page
reads
`src/licenses/notices.generated.json`, which is not committed:
`scripts/licenses/generate.js` writes it after every `npm ci` or
`npm install` (`postinstall`), and again on EAS after `pod install`
(`eas-build-post-install`), so an EAS build adds the iOS pods' notices too. It
reads:

- every package in `package-lock.json` that is not a dev dependency and is
  installed, with its `LICENSE`, `COPYING` or `NOTICE` files, or, for a
  package that ships none, the standard text of the license it declares from
  `scripts/licenses/texts/` (the build fails if a package declares no license
  at all, or one with no text there);
- each font's `LICENSE_FONT` file, as its own entry;
- `modules/two42-mls/rust/licenses.json`, the Rust crates and the C code
  compiled into the Messages library, written by `scripts/licenses/rust.js`
  (see the module's README);
- two42's own `LICENSE` and `LICENSE-EXCEPTION.md` at the repository root.

A checkout whose `node_modules` predates the script has no file, and Metro
fails to resolve it: run `npm run licenses`.

## Serving and Supper club

Signing up to serve, and moving a supper, go through the web app's routes with
the member's token, because those routes book the date and send the emails.
The other Supper club writes are the member's own, through the same database
functions and tables the web page uses. The app shows a date or a reply as
taken only after the answer, then reads the page again.

The calendar link is made by the web app and shown once. The app keeps it in
memory for that screen only and never logs it: the token in it opens the
member's suppers and their addresses.

`supabase/seed.sql` has one team and no Supper club. The demo backend adds a
team's roster, sign-up settings and dates (`src/demo/serving.ts`) and a
rotation in each group, one with its tables published and one taking sign-ups
(`src/demo/supperClub.ts`), so the simulator flow has both to open.

A team's page gives its dates only to the people on the team and the people
who manage teams, as the server does. Asking to join, the requests that wait
and each answer go through the database's own functions. The demo's Welcome
Team takes requests and starts with two waiting, for the `team-requests` flow
to ask and cancel as a member, and approve and decline as the church admin,
who leads that group.

**Move supper** uses the date picker from `@expo/ui`, a native module, so a
development build made before it was added needs rebuilding.

## Colors, light and dark

**Settings** has **Appearance**: **System** (the default) follows the phone's
Light / Dark setting, and **Light** or **Dark** overrides it for the whole app.
`src/theme/appearance.ts` keeps the choice in the phone's secure store and
applies it with `Appearance.setColorScheme` before the splash screen hides;
`"unspecified"` hands the app back to the phone. `userInterfaceStyle` in
`app.config.ts` stays `"automatic"`: a fixed value there would pin the app to
one mode. `src/theme/palette.ts`
holds every color's light and dark value; `src/theme/tokens.ts` turns each into
an iOS dynamic color, so a view that reads `colors.<token>` switches while the
app is open, with no render. The palette and its contrast table are in
`docs/design/IPHONE-APP.md`.

- A screen never writes a color value: `src/theme/noLiterals.test.ts` fails on
  a hex or `rgb()` literal outside `src/theme/`. A group's color is data, the
  same in both modes.
- To add a color, give it a light and a dark value in `palette.ts` and a row in
  `contrastPairs` for each ground it is drawn on. `palette.test.ts` measures
  every row in dark: 4.5:1 for text, 3:1 for icons and dividers.
- A token is a dynamic color object on iOS, not a string, so it cannot be
  joined or parsed. Where a prop needs a plain value, or a different image per
  mode, use `useScheme()` from `src/theme/useScheme.ts` in a component, or
  `Appearance.getColorScheme()` inside an event handler. Never read
  `Appearance` during render.
- `white` is for text on a Clay fill or a group's color; text on an `espresso`
  fill uses `onEspresso`, and a text field's ground is `field`.

Android has no dynamic colors, so there `colors.<token>` from `tokens.ts` is
the light value in both modes. A screen or control that draws in dark mode on
Android takes its colors in render instead:

- `useColors()` from `src/theme/useColors` gives the mode's plain values on
  Android and the same dynamic colors as `tokens.ts` on iPhone. The shared
  controls in `src/ui/`, sign-in and the first-run pages all use it.
- `themedStyles((colors) => StyleSheet.create({ … }))` makes a hook for a style
  sheet with a color in it.
- A page that has not moved yet is named in `LIGHT_ON_ANDROID` in
  `src/app/(member)/_layout.tsx`. It draws inside `LightPages`, which keeps the
  shared controls light too, so nothing on it is light on light. Take a page off
  the list once it, and every page it opens, uses `useColors()`.

## Icons

Every icon is drawn through `src/ui/Icon.tsx`, with one plain name per icon
(`add`, `edit`, `calendar`, `people`). Its `ICONS` table gives each name the SF
Symbol an iPhone shows and the Material Symbol an Android phone shows. Android
draws the Material Symbols font that `expo-symbols` already ships, loaded when
the app runs, so the table needs no other package and no rebuild.

An icon keeps the size it is given at every text size, on both phones. On
Android the symbol is a letter, which would outgrow its box, so `Icon` undoes
the phone's text scaling.

| Where | Use |
| --- | --- |
| On a screen, and `Row`'s `icon` | `<Icon name="add" size={22} tintColor={colors.clayText} />`, `<Row icon="add" />` |
| A `Stack.Toolbar` button, menu or menu action | `const toolbarIcon = useToolbarIcon();` at the top of the component, then `icon={toolbarIcon("add")}`. It takes only the names in `TOOLBAR_ICON_NAMES` |
| A tab | `<NativeTabs.Trigger.Icon {...tabIcon("home", "homeFilled")} />` |

Android's toolbar takes an image, not a symbol name, and leaves out a button
that has neither an image nor words. So the app draws each toolbar icon from the font before the
first screen shows, three tries, and tries again after 10 seconds, 1 minute
and 5 minutes and each time the app comes back to the front. Until an icon is
drawn, and when it can't be, the toolbar shows the image of that icon that
ships in the app: a vector drawable in `assets/toolbar/`, named for its
Material Symbol and listed in `src/ui/toolbarImages.android.ts`. It is the
same outline at the same size, and the toolbar gives both the same color, so a
person sees no difference. The iPhone ships none of these images.

A drawn icon is a file in the app's cache folder, which Android may empty
while the app runs. Each time the app comes back to the front it checks those
files: an icon whose file is gone shows its shipped image and is drawn again.

To add an icon:

1. Pick a plain name for what the icon shows or does, never a platform's
   symbol name. A filled version is its own name (`home`, `homeFilled`).
2. Find the SF Symbol in Apple's SF Symbols app and the Material Symbol at
   [fonts.google.com/icons](https://fonts.google.com/icons). Material Symbols
   come in one outlined style here, so a filled name takes its outline's symbol.
3. Add the row to `ICONS`, in alphabetical order:
   `inbox: { ios: "tray", android: "inbox" }`.

To use an icon in a toolbar for the first time, also:

1. Add its name to `TOOLBAR_ICON_NAMES` in `src/ui/Icon.tsx`.
2. Write its image, by its Material Symbol:
   `node scripts/toolbar-icons.js inbox`.
3. Add the row to `TOOLBAR_IMAGES` in `src/ui/toolbarImages.android.ts`:
   `inbox: require("../../assets/toolbar/inbox.xml")`.

`npm run typecheck` refuses a symbol name either platform doesn't have, and
`src/ui/Icon.test.tsx` fails a name missing either symbol. Lint refuses an
`expo-symbols` import anywhere but `src/ui/Icon.tsx`, and
`src/ui/iconUse.test.ts` fails a toolbar or tab that names a symbol itself,
which lint can't see because the router takes those names with no import.
`npm run typecheck` also refuses a toolbar icon that is not in
`TOOLBAR_ICON_NAMES`, and a name there with no row in `TOOLBAR_IMAGES`.
`src/ui/toolbarImages.test.ts` fails a row whose file is missing or is not
the outline the installed font draws, and a file in `assets/toolbar/` that no
row uses.

The images in `assets/toolbar/` are never edited by hand. When
`@expo-google-fonts/material-symbols` moves to a new version and that test
fails, write them all again with `node scripts/toolbar-icons.js`.

The Group tab's Prayer row uses a drawn image (below), the same on both platforms.

## Drawn images

`scripts/app-images.swift` draws the demo backend's two stand-in photos. To
draw them again, on a Mac:

```bash
cd mobile
swift scripts/app-images.swift
```

Choosing a profile photo uses `expo-image-picker` and `expo-image-manipulator`,
which are native modules: rebuild the development build after pulling them.

Printing a contact list or name cards makes a PDF with `expo-print`, also a native module:
rebuild the development build after pulling it. An app built without it has no
**Print** item.

Adding a member who has an account to a household, and searching for one, go
through the web app's `/api/household/link-member` and
`/api/household/search-members` with the member's access token, because
writing another person's household needs the web app's service access.

## TestFlight

Publishing a release runs `.github/workflows/mobile-testflight.yml`, which
starts an iOS build on Expo's machines with the `production` profile and
`--auto-submit`. Expo builds and signs it, bumps the build number, and uploads it
to TestFlight; Apple's processing takes another 10 to 20 minutes. The workflow
waits for the build and the upload, and ends red if either errors or is
canceled, so a green run means the build is on TestFlight. It allows three hours
for a queued build; cancelling the run does not cancel the build on Expo. To
build any branch, run the workflow by hand (Actions › Mobile TestFlight › Run
workflow). Either way the build first waits for a passed full simulator run of
the commit ("When each run happens" above), which can take two hours or more
when the workflow has to start one; "skip simulator" on a run by hand builds
without it.

The app's version is the release's version: the release PR writes it into
`app.config.ts` (`extra-files` in `release-please-config.json`), and
`app.config.test.ts` fails if the two differ. Never edit it by hand. Each upload
gets the next build number, so TestFlight shows a release as, say, 0.37.2 (3).

Builds run on releases rather than on every push to `main` because the
`production` profile reads EAS's `production` environment, where the three
`EXPO_PUBLIC_` values point at production, and production only moves on a
release. A build from `main` could call a migration or web route production
does not have yet. To try unreleased changes on a phone, use the development
variant (`npm run ios:device`) against the local stack or a test church in
production.

Set up once, outside this repo:

- Expo organization `two42` with project `@two42/two42`, and its iOS
  credentials in EAS: App Store Connect API key, distribution certificate,
  App Store provisioning profile and push key (`npx eas-cli credentials`).
- `submit.production.ios.ascAppId` in `eas.json`: the Apple ID of the app in
  App Store Connect. The workflow submits non-interactively, which EAS refuses
  without it.
- `EXPO_TOKEN`: a repository secret holding the token of an organization robot
  user with the Developer role.
- The three `EXPO_PUBLIC_` variables in EAS's `production` environment.
- **Supabase redirect URL**: add `two42://auth/callback` to the allowed
  redirect URLs of the production project, or the reset and email change
  confirmation links cannot open the app.

To build by hand from a Mac:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

### Adding an iPhone capability

The App Store provisioning profile EAS signs with lists the app's capabilities
(push, Associated Domains, Sign in with Apple…). A capability the app asks for
but the profile lacks fails the TestFlight build at signing, after every pull
request check has passed. `ios-entitlements.json` holds the iOS entitlements the
production app resolves to after config plugins run, and
`iosEntitlements.test.ts` fails when `app.config.ts` or a plugin changes them.
When it does, in this order:

1. Turn the capability on for `app.two42.mobile` at
   [developer.apple.com](https://developer.apple.com) (Certificates,
   Identifiers & Profiles › Identifiers) and save it.
2. Delete and regenerate the App Store provisioning profile with
   `npx eas-cli credentials -p ios`. This does not turn the capability on by
   itself, so step 1 comes first, or the new profile still lacks it.
3. Then update `ios-entitlements.json` to the resolved entitlements the test
   prints.

Only a changed Associated Domains entry needs just step 3. A new identifier
in any other entitlement, such as an App Group or iCloud container, is
registered with Apple against the app and needs all three steps. The test
resolves the config with `EXPO_PUBLIC_API_URL=https://app.two42.io`, the
production value, because the Associated Domains entitlement is built from it.

**EAS Update** (not set up): `npx eas-cli@latest update:configure` adds
`expo-updates`, so JavaScript-only changes can reach installed builds without a
new TestFlight build.

## Minimum supported version

The app asks the web app for `/api/app-version` at launch and each time it
returns to the foreground, with no session. Below its platform's minimum,
`UpdateGate` (`src/update/`, mounted once in `src/app/_layout.tsx`) shows only
the update screen in place of the navigator. If the read fails for any reason
the app carries on as it was: a failed read never shows the screen and never
takes it away.

The minimums live in the web app, in `lib/appVersion/minimum.json`, and only a
pull request that removes something an installed version uses raises one:
[`docs/contributing/database-changes.md`](../docs/contributing/database-changes.md).

The demo build asks no server. Its test-only screen, `two42://update-check`,
makes the check answer "too old" so `.maestro/update.yaml` can see the screen;
relaunch the app to clear it.

## Versions Expo supports

Expo pins the versions of React Native and of its own packages for each SDK.
Renovate leaves those packages alone; a weekly job takes them from Expo's
update tool instead (`.github/workflows/mobile-expo-versions.yml`).

- Each week, or when the maintainer starts it by hand, the job runs
  `npx expo install --fix` on `main`. When the tool changes something, the
  release bot opens one pull request, `chore(mobile): update the phone app to
  the versions Expo supports`, and later runs update that same pull request.
- It changes `package.json`, `package-lock.json` and, for a patched package
  that moved, the name of its file in `patches/`. It never changes the content
  of a patch, and it stays on the Expo SDK that `main` uses.
- Expo's tool can offer a moved package's config plugin for `app.config.ts`.
  The job never changes that file; the pull request names each plugin the
  tool offered.
- If a patch does not apply to the version Expo's tool picks, the job holds
  that package back and moves the rest. The pull request says so, and every
  later run tries the package again.
- `patches/behaviors.json` says, for each patched package, what its patch does
  in the app. The pull request names it as the thing to check on the iPhone.
  Add a line there with every new patch: the run fails when a patched package
  moves and has none.
- The maintainer merges the pull request after `npm run ios:check -- all`
  passes. Nothing merges it by itself.
- The run fails when Renovate's list of these packages (`renovate.json5`) and
  Expo's list differ. Correct `renovate.json5` by hand.
- After a failed run, start a new one with Run workflow. A re-run keeps the
  commit of `main` it started from, and stops once `main` has moved.

## Upgrading the Expo SDK

The app stays on the newest stable Expo SDK. Expo ships a new SDK every two to
three months, each tied to a React Native release.

- **One at a time.** Upgrade from each SDK to the next, never skipping one, and
  never fall more than one SDK behind.
- **Start on the beta.** When Expo publishes a new SDK on npm's `next` tag,
  upgrade a branch to it and run every check: type check, lint, unit tests,
  every simulator flow, and a TestFlight build for internal testers only.
  Nothing from the beta reaches members.
- **Ship within 7 days of stable.** When the SDK reaches npm's `latest` tag,
  move the branch to it, fix what's left, and ship it in the next release. Only
  a blocker with its own ticket moves that date.
- **Its own store release.** An SDK upgrade changes native code, so it always
  ships through the App Store and Play Store, never as an over-the-air update,
  and never in the same release as a large feature.

The steps:

```bash
npx expo install expo@^<N>.0.0   # expo@next while it is a beta
npx expo install --fix
npx expo-doctor
```

Then read that SDK's changelog for breaking changes, rebuild the native
modules under `modules/` and run their checks, and run
`npm run ios:check -- all`.

A bump of a patched package makes `patch-package` name its patch for the new
version. Apply the patch to the new version and commit it under the new name;
the check in "Patches to native source" reads what the patch changes, not its
name, so it needs no change.

The `ios` and `android` folders are generated for the SDK they were made with,
so regenerate any that exist before the next local build:

```bash
EXPO_PUBLIC_APP_VARIANT=development npx expo prebuild --clean
```
