# two42 for iPhone

The member app: Home, Calendar, Prayer, Directory and Group for the groups a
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
| Push switches | `event_reminders`, `announcements` on the member's own `push_devices` rows |
| Push tap data | `kind: "event_reminder"` with `groupId`, `eventId`; `kind: "announcement"` with `groupId`, `announcementId` |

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

`.github/workflows/mobile.yml` runs the same checks on Linux. On every push
to a pull request that changes something under `mobile/` (or the workflow
itself), it also runs a short simulator smoke test on a macOS runner: a
Release build of the app for the iOS Simulator (see "Which build a pull
request gets") and the Maestro flows from `.maestro/` the change calls for, on
a standard iPhone (iPhone 17, or the closest the runner has). The screenshots
are the run's `mobile-screenshots` artifact. Each flow is stopped after ten
minutes and counted as failed. A newer push cancels the run still going for
the push before it. Adding the `ios-screenshots` label starts a run too, even
when the pull request changes only a web module the app copies. A push to such
a pull request starts none until the label is added again; one that changes the
app needs no label. It is not a required check.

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
fingerprint, the other two per `package-lock.json` and `app.config.ts`. A
pull request saves one only when `main` has nothing under its key, which
takes a change to the native code. Each release changes the fingerprint,
because the version in `app.config.ts` is part of it, so the first push after
a release is a full build.

The saved `.app` is only as good as the fingerprint. When you change how the
job builds the app (the `xcodebuild` arguments in the workflow), raise
`SIM_APP_RECIPE` there so no `.app` built the old way is reused.

### Which flows run when

The flows, in groups:

| Group | Flow | Signed in as |
| --- | --- | --- |
| tabs | `tabs.yaml`: every tab, one event and the profile menu | a member |
| setup | `setup.yaml`: first-time setup | the member with setup still to do |
| roles | `roles.yaml`: Home, Calendar, the Group tab, Give, Lessons, the profile menu, the Directory and the Household page | a leader, then the church admin |
| directory | `directory.yaml`: the Directory's filters and entries and the household pages | a member |
| groups | `groups.yaml`: About, Edit About, Find a group and the Add or Request a group form | a member, a leader, then the church admin |
| areas | `serving-supper.yaml`: Serving and Supper club | a member, a leader, then the church admin |
| account | `settings.yaml`: Settings, the email switches, Send feedback, Download my data and the Delete my account review | a member, a leader, then the church admin |
| church-admin | `church-admin.yaml`: Home's church requests, Requests, Members, a member's role, Edit member, Invite member, Import members, Export members, the Delete account review, Groups, a group, Manage leaders, Add leader, Add group, Households, a household, Edit household, Usage and Church settings | the church admin and a leader, then a member |
| reduce-transparency | `tabs.yaml` with Reduce Transparency on (nightly, or when named) | a member |

**On a pull request**, the job runs only the groups the changed paths call
for, each once, at the default text size, in light mode. A group that runs as
several roles runs only as a leader, and its member and church admin runs wait
for the nightly run; the tabs, setup and directory flows run as a member, as
always. Reduce Transparency, dark mode and the largest text size wait for the
nightly run too:

- The tabs group always runs.
- A change to one area's screens adds that area's group: Serving, Supper club
  and their Home cards add areas; About and Find a group add groups;
  Settings, Notifications, Send feedback and Delete my account add account;
  first-time setup adds setup; the Directory and the Household page add
  directory and roles; Home, Calendar, Give and Lessons add roles; Church
  admin's pages add church-admin, which runs as the church admin on a pull
  request too, since only a church admin sees them.
- A changed flow file adds the groups that run it, directly or through a
  flow that runs it: `prayer.yaml` adds prayer, `give.yaml` adds roles, and
  `open-tab.yaml`, which nearly every flow runs, adds nearly every group.
  `tabs.yaml` adds nothing, since the tab flow always runs.
- An area's own files in `src/data/` and `src/demo/` add that area's group:
  the prayer board, serving, Supper club, people, Group settings, event
  writes, account, links, announcements, Give and Lessons each have rows.
- The files every feature adds a member to — `src/data/backend.ts`,
  `src/data/supabaseBackend.ts`, `src/data/types.ts`, `src/demo/backend.ts`,
  `src/demo/types.ts`, `.maestro/run-devices.sh` and `.maestro/paths/` —
  add whatever the rest of the change calls for, and every group when it calls
  for none. Type check, lint and the unit tests cover their other members on
  every push, and the screens that use a new member change in the same pull
  request. A change to one of their existing members that breaks another
  area's screen is caught by the nightly run.
- A file the pull request adds under `src/` but outside `src/app/` that the
  table doesn't name counts the same way: only what imports it can reach a
  screen, and that changes in the same pull request. The workflow passes the
  added paths with `--added`. A platform file (`.ios`, `.native`) is the
  exception: it replaces a module for importers that did not change.
- Every other shared path runs every group but reduce-transparency: the
  theme, any `_layout.tsx`, `src/ui/`, a changed copy in `src/shared/`, the
  rest of `src/data/` and `src/demo/`, the rest of `.maestro/`,
  `package.json`, `package-lock.json`, `app.config.ts` and the workflow file.
  So does any path the table doesn't name.
- Tests, Markdown files, `docs/`, `docs-site/` and `scripts/` add nothing.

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
paths of real feature pull requests it checks. When you add a flow file, add
it to a group in `run-devices.sh`: the flow file then selects that group with
no row. Until then the new file still runs, by itself as a member, whenever
every group runs, and the test fails. Give the new screens and the area's
data and demo files rows, either in `path_table` or, simplest, in a file of
your area's own under `.maestro/paths/`, one `groups|pattern` line each, in
the table's form; blank lines and lines starting with `#` are skipped.

**The full run**, nightly on `main`, when run by hand from the Actions tab,
and before each TestFlight build, covers every screen shape, in five parts
on up to four macOS runners at once (one is left for pull requests): an
iPhone SE (or the smallest current iPhone), a standard
iPhone, a Pro Max, the widest iPhone the runner offers, and a 13-inch iPad.
Every shape runs the tabs and setup groups at the default and the largest
accessibility text size. The standard iPhone also runs every other group,
and then the tabs, roles, groups and areas groups again in dark mode (their
screenshots end in `-dark`). Every group runs as each of its roles. Dark mode, the largest text size and
the member and church admin runs of the multi-role groups are checked only on
these runs, so run the
job by hand for a change that could differ in any of them.

`run-devices.sh --shard K/N` picks part K of N, so the five parts together
are exactly the full run: the iPhone SE, Pro Max, widest iPhone and iPad go
whole to parts 1 to 4 in turn, and the standard iPhone's runs are cut in
order so each part takes about as long, counting a simulator's first boot as
three flow runs. Part 5 takes the rest of them, dark mode and Reduce
Transparency included, so a new flow always lands in a part. Each part has
about 14 flow runs and a limit of 150 minutes, and uploads its own
`mobile-screenshots-K` artifact. To see a part's runs:

```sh
.maestro/run-devices.sh --shard 2/5 --dry-run
```

### When each run happens

| Run | When | What it does |
| --- | --- | --- |
| Smoke test | Every push to a pull request that changes the app | The flows the change calls for, one iPhone; not required to merge, and it keeps going after the pull request merges |
| Cache build | A push to `main` that changes the app | Builds and saves the caches; runs no flows |
| Full run | Nightly (`17 6 * * *` UTC), by hand, and before each TestFlight build | Tabs and setup on every shape, every flow on the standard iPhone, in five parts |
| Watch | Every four hours (`41 */4 * * *` UTC) | Looks over recent runs and reports the ones below |

GitHub starts this repository's scheduled runs late, often by many hours, and
can skip one. A run waiting for a macOS runner is not stuck: GitHub sometimes
has none free for hours, and a part's time limit starts only when it gets one.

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

The watch reads only the Mobile workflow's runs. A full run that a TestFlight
build starts reports its own failures, but one GitHub never starts, or leaves
waiting for hours, is not noticed: open the release's TestFlight run if no
build appears.

What to do:

1. Open the run from the issue. Each part's log names the flows that failed
   and why; its `mobile-screenshots-K` artifact has the screens, and the
   smoke test's is `mobile-screenshots`.
2. A flow that failed on a real change: fix it in a pull request, and run
   `npm run ios:check -- <groups>` on a Mac first.
3. A part that timed out or was cancelled: **Re-run failed jobs** on the run
   page runs only those parts again. A part still waiting for a Mac has not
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

The group names are the ones in the table above; an unknown name stops it
before anything is built. With no name, it lists the paths this branch changes
against `origin/main`, committed or not, and lets `run-devices.sh` choose from
them as it does on a pull request, so fetch `origin/main` first.

It builds the demo app once per native fingerprint, as CI does, and keeps the
`.app` in `~/.cache/two42-ios-check/`, shared by every worktree. When the
saved app matches, it copies it and swaps in this checkout's JavaScript
(`scripts/ios-swap-bundle.sh`); otherwise it generates the iOS project and
makes a Release simulator build, which takes a while the first time. A change
to a package with native code, `app.config.ts` or the `scripts` in
`package.json` changes the fingerprint. At the end it prints the build path,
the minutes each step took, the flows it ran, and the result; put those in
the pull request's description. Screenshots and Maestro's output land in
`build/ios-check/run`. One check runs at a time on a Mac.

It needs:

- Xcode, the full app. The script sets `DEVELOPER_DIR` to
  `/Applications/Xcode.app/Contents/Developer` unless it is already set.
- Java 21: `brew install openjdk@21`. The script points `JAVA_HOME` at it
  unless it is already set.
- `jq`: `brew install jq`.

It downloads Maestro 2.13.0 once into `~/.cache/two42-maestro` and checks its
SHA-256.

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

Use `"kind": "announcement"` with `"announcementId"` for an announcement.

## Run it on your iPhone

```bash
cd mobile
npm run ios:device
```

This builds with `EXPO_PUBLIC_APP_VARIANT=development` and installs "two42 Dev"
on the iPhone plugged into the Mac. It has its own bundle ID, so it sits next
to the TestFlight app instead of replacing it. Xcode signs it with your Apple
developer team the first time. When the `ios` folder is missing or was
generated for the other variant (by `npm run ios:check`, say), the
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

## Device permissions

The app asks for each of these only when the member uses the feature, and each
has its own sentence in `app.config.ts`:

| Permission | Asked when | Used for |
|---|---|---|
| Calendar (add only) | **Add to calendar** on an event | Opening the system's new-event form |
| Contacts | Never: the system's new-contact form, opened by **Save to my phone contacts** on a Directory entry, needs no access | The sentence is required because the app includes the Contacts module |
| Photos | **Change photo** on the profile form | Choosing a profile photo |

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

**Move supper** uses the date picker from `@expo/ui`, a native module, so a
development build made before it was added needs rebuilding.

## Colors, light and dark

The app follows the phone's Light / Dark setting and has no setting of its own
(`userInterfaceStyle: "automatic"` in `app.config.ts`). `src/theme/palette.ts`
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

## Drawn images

`scripts/app-images.swift` draws the images no SF Symbol gives as is: the
Prayer tab's praying hands without sparkles (`assets/tabs/`, template PNGs at
@2x and @3x from `hands.sparkles` and `hands.sparkles.fill` with palette colors
black and clear, the sparkles being the symbol's second layer) and the demo
backend's two stand-in photos. To draw them again, on a Mac:

```bash
cd mobile
swift scripts/app-images.swift
```

Choosing a profile photo uses `expo-image-picker` and `expo-image-manipulator`,
which are native modules: rebuild the development build after pulling them.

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
