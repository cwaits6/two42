# two42 for iPhone

The member app: Home, Calendar, Prayer, Directory and More for the groups a
member belongs to. It is an Expo (React Native) app that talks to the same
Supabase backend as the web app, signed in as the member, so row-level
security decides what it can read. Leader, church admin and operator pages
stay on the web; More links out to them.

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
| `EXPO_PUBLIC_API_URL` | The web app's origin, e.g. `https://two42.io`; More opens its pages, and Prayer reads and posts through it, since only the web app holds the prayer key |
| `EAS_PROJECT_ID` | From `eas init`; push tokens need it |

`EXPO_PUBLIC_DEMO_MODE=1` switches to a fixture backend copied by hand from
`supabase/seed.sql`; a unit test fails when the two drift apart. Only the
simulator checks in CI use it, and
`app.config.ts` refuses it in any EAS build.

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

`.github/workflows/mobile.yml` runs the same checks on Linux. On a pull
request that carries the `ios-screenshots` label it also builds the app once
for the iOS Simulator on a macOS runner and runs `.maestro/tabs.yaml` on a standard iPhone (iPhone 17, or the closest
the runner has) at the default and the largest accessibility text size; each
flow is stopped after six minutes and counted as failed. Weekly, and when run
by hand from the Actions tab, the same job covers every screen shape: an
iPhone SE (or the smallest current iPhone), a standard iPhone, a Pro Max, the
widest iPhone the runner offers, and a 13-inch iPad. The screenshots are the
run's `mobile-screenshots` artifact. A pull request without the label skips
the simulator job, which takes about an hour. It is not a required check.

## Check it on the Simulator before pushing

`scripts/ios-local-check.sh` runs the pull request's simulator check on this
Mac. It needs:

- Xcode, the full app. The script sets `DEVELOPER_DIR` to
  `/Applications/Xcode.app/Contents/Developer` unless it is already set.
- Java 21: `brew install openjdk@21`. The script points `JAVA_HOME` at it
  unless it is already set.
- `jq`: `brew install jq`.
- A booted iPhone simulator: `open -a Simulator`.

```bash
cd mobile
scripts/ios-local-check.sh
```

It downloads Maestro 2.13.0 once into `~/.cache/two42-maestro` and checks its
SHA-256, generates the iOS project, makes a Release simulator build of the demo
app, installs it on the booted iPhone, and runs `.maestro/tabs.yaml` at the
default and the largest text size. Screenshots land in
`build/ios-check/screenshots`. The simulator is set back to the default text
size at the end.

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

## Photos

People's photos are stored in private buckets. The app signs each stored photo
value as the member, so the storage policies only ever give it a link for a
photo in the member's own church, and keeps each link until shortly before it
expires. Initials show while a photo loads and whenever it can't be shown.
Neither the seed nor the demo backend has photos, so the Simulator shows
initials everywhere.

Choosing a profile photo uses `expo-image-picker` and `expo-image-manipulator`,
which are native modules: rebuild the development build after pulling them.

Adding a member who has an account to a household, and searching for one, go
through the web app's `/api/household/link-member` and
`/api/household/search-members` with the member's access token, because
writing another person's household needs the web app's service access.

## Before TestFlight

Steps for the maintainer; none of them can be done from this repo.

1. **Xcode** on the Mac, for local Simulator runs.
2. **Apple Developer Program** enrollment.
3. **Expo account**: `npx eas-cli@latest login`, then `npx eas-cli@latest init`
   in `mobile/` and set the project id it prints as `EAS_PROJECT_ID` in the
   EAS environment variables (`app.config.ts` is dynamic, so `eas init` cannot
   write it there). `eas-cli` reads the id from the config it evaluates
   locally, before it loads those variables, so also export `EAS_PROJECT_ID`
   in the shell, or CI job, that runs it. Create an Expo access token for CI
   if builds should run there.
4. **App Store Connect**: create the app record with bundle ID
   `app.two42.mobile`, and an App Store Connect API key for `eas submit`.
5. **Supabase redirect URL**: add `two42://auth/callback` to the allowed
   redirect URLs of the staging and production projects, or the reset and
   email change confirmation links cannot open the app.
6. **EAS environment variables** for `preview` and `production`: the three
   `EXPO_PUBLIC_` values above, pointing at staging for test builds.
7. Build and submit:

   ```bash
   export EAS_PROJECT_ID=<project id printed by eas init>
   npx eas-cli@latest build --platform ios --profile production
   npx eas-cli@latest submit --platform ios --profile production
   ```

8. **EAS Update** (optional): `npx eas-cli@latest update:configure` adds
   `expo-updates` and the update URL once the project exists.

Push delivery to a real phone also needs the backend's push tables, RPCs and
sender, plus its push credentials.
