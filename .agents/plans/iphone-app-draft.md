# iPhone app: first working draft

Implementation plan for Linear **T42-342** ("Use two42 as an app on iPhone"), project **Phone apps**.
Written to be executed end to end by one autonomous run (for example Archon's `archon-plan-to-pr`)
on the maintainer's Mac, which has Xcode, the iOS Simulator and the shared local Supabase stack.

**Outcome of this run:** a draft PR adding a working Expo app in `mobile/` that signs in against the
local stack and shows the core member screens on the iOS Simulator, with screenshots. TestFlight is
**not** part of this run (it needs the paid Apple account and keys); see "After this run" at the end.

Read first: `CLAUDE.md`, `AGENTS.md`, `CONTEXT.md` (product words: household, leader, event, Add /
Delete / Remove), `docs/design/DESIGN.md` (palette and type), and `docs/contributing/issues-and-prs.md`.

---

## 1. Fixed decisions (do not change)

These are shared with a parallel backend ticket (T42-341). Changing any of them breaks the other side.

| Item | Value |
|---|---|
| Framework | One Expo (React Native) app for iPhone and Android, TypeScript strict |
| Folder | `mobile/` — the app's own `package.json`, not an npm workspace of the web app |
| iOS bundle ID / Android package | `app.two42.mobile` |
| URL scheme | `two42://` |
| Expo slug | `two42` |
| Password reset redirect | `two42://auth/callback` |
| Env vars | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_API_URL` |
| API calls to `app/api/*` | `Authorization: Bearer <supabase access token>` (server support lands in T42-341) |
| Push registration | `rpc('register_push_device', { p_token, p_platform })` after sign-in and on app start; `rpc('unregister_push_device', { p_token })` on sign-out |
| Push switches | `event_reminders`, `announcements` booleans on the member's own `push_devices` rows |
| Push tap routing | `data.kind = "event_reminder"` (`groupId`, `eventId`) opens `/g/{groupId}/calendar/{eventId}`; `data.kind = "announcement"` (`groupId`, `announcementId`) opens `/g/{groupId}/announcements/{announcementId}` |

`push_devices` and both RPCs do not exist until T42-341 merges. Put every call to them behind one
module (`mobile/src/push/devices.ts`) that no-ops with a logged warning when the RPC is missing.

## 2. Where you have leeway

Everything not in section 1 is your call. If you find a better library, structure, screen layout or
interaction than this plan suggests, use it and say why in the PR body under "Deviations from the plan".
The design canvas is the reference for look and flow, not a pixel spec. Two hard limits:

- Stay inside `mobile/`. The only files outside it you may touch: add `mobile` to the ignore lists in
  the root `tsconfig.json` and `eslint.config.mjs`, a new root `.vercelignore` listing `mobile/` (and `.gitignore` entries for the
  app's build output), plus a new `.github/workflows/mobile.yml`. Never edit `app/`, `lib/`,
  `components/` or `supabase/`.
- No custom native code (no hand-edited `ios/` folder committed; use config plugins and Continuous
  Native Generation).

## 3. Stack

- Latest stable Expo SDK (check `npx create-expo-app@latest`; 56 or newer), Expo Router.
- Native tabs from Expo Router (the system tab bar; iOS 26 draws it in Liquid Glass). Check the import
  path for the installed SDK (`expo-router/unstable-native-tabs` before SDK 58, `expo-router/native-tabs` after).
- `expo-glass-effect` and Expo UI (`@expo/ui/swift-ui`) for glass surfaces and native controls where
  the iOS designs use them.
- `@supabase/supabase-js` with the session stored in `expo-secure-store`.
- `expo-notifications`, `expo-calendar`, `expo-linking`.
- Jest (`jest-expo`) for unit tests. ESLint with no `console` (see Logging below).

## 4. Design reference

Clickable mockups: https://claude.ai/artifact/3PpyUCFDf8rEDJPBHDRFfu (iOS page). If you cannot open
it, follow this summary:

- Five tabs: **Home, Calendar, Prayer, Directory, More**.
- The group name at the top of Home opens a group switcher sheet.
- Liquid Glass: floating translucent capsule tab bar, glass circle buttons in the top bar, floating
  sheets. Colors from `docs/design/DESIGN.md` (Clay, Marigold, Espresso, Warm Paper).
- Large type that follows the phone's text size setting (Dynamic Type), 44-point minimum touch targets,
  high contrast. Never describe the audience by age, in copy or comments.
- Copy is plain and functional, verb + noun labels, product words from `CONTEXT.md`.

## 4a. Every screen shape

The app must lay out correctly on every iPhone the installed Expo SDK supports, plus iPad, without a
separate code path per device. Sizes to design and test for:

| Shape | Example | What to handle |
|---|---|---|
| Small iPhone | iPhone SE (4.7-inch) | Nothing clipped at the largest text sizes; lists scroll instead of squeezing |
| Standard and large iPhone | iPhone 17 / 18, Pro Max | Notch or Dynamic Island safe areas, home indicator |
| iPhone Duo, folded | 5.4-inch outer display | Same as a small iPhone |
| iPhone Duo, unfolded | 7.6-inch inner display, near-square | Wide layout; survives folding and unfolding mid-use without losing the screen or scroll position; Split View next to another app |
| iPad | Any current iPad, full screen and Split View | Same wide layout as the unfolded Duo |

Rules:

- Lay out from the window's width (`useWindowDimensions`), never from a device model or a fixed width.
- Below about 600 points wide: one column, as in the mockups. From about 600 points: list and detail
  side by side for Calendar, Prayer, Directory and Announcements, and content held to a readable
  maximum width elsewhere. The exact breakpoint is your call.
- Allow both orientations on the unfolded Duo and iPad; portrait only is fine on standard iPhones.
- Set `ios.supportsTablet: true` so iPad and the Duo's large screen get the real layout, not a scaled
  iPhone app.
- Respect safe areas everywhere (`react-native-safe-area-context`), including the Duo's side Dynamic
  Island in landscape.

## 5. Data: read what the web app reads

The app talks to Supabase directly as the signed-in member, so row-level security does the tenancy
work. Reuse the web app's queries instead of inventing new ones: before writing each screen, read the
matching web page and its `lib/` helpers and copy the table, columns and filters.

| App screen | Web source to mirror |
|---|---|
| Group list and switcher | `lib/groups/memberships.ts`, `lib/groups/active.ts`, `app/g/[groupId]/layout.tsx` |
| Home (group home, announcements) | `lib/groups/groupHome.ts`, `lib/groups/groupHomeReads.ts`, `app/g/[groupId]/announcements/` |
| Calendar list and event detail, RSVP | `app/g/[groupId]/calendar/`, `lib/groups/calendar.ts`, `lib/events/` (`events`, `rsvps`) |
| Prayer list, Add request | `app/g/[groupId]/prayer/`, `lib/prayer.ts` (`prayer_requests`, `prayer_wall`) |
| Directory | `app/g/[groupId]/directory/`, `lib/directory/` (`profiles_directory`) |
| Profile and household | `app/profile/`, `app/household/`, `lib/household.ts` |

Rules carried over from the web app:

- Never select `*` from `profiles` and never read `profiles.email`. Select the columns in
  `lib/profileColumns.ts`; read the member's own address with `rpc('get_own_email')`; read other
  people through `profiles_directory`. Copy the column list into `mobile/src/data/profileColumns.ts`
  (the app cannot import from the web app's `lib/`).
- Copy pure helpers you need (dates, recurrence, names) into `mobile/src/shared/` rather than importing
  across the folder boundary. Note each copied file's source path in a one-line comment.

## 6. Logging

Mirror `lib/log` in `mobile/src/log.ts` (same call shape). No `console` calls; enforce it with ESLint.
Never log tokens, email addresses or anything a person typed.

## 7. Milestones

Commit after each milestone. Each has a check you run before moving on.

1. **Scaffold.** `mobile/` app with the section 1 identity in `app.config.ts`, design tokens, the
   five-tab shell with placeholder screens, `eas.json` with `development`, `preview` and `production`
   profiles, Jest, ESLint, `mobile/README.md` (how to run on the simulator, env vars), and the root
   ignore-list and `.vercelignore` lines.
   - Check: `cd mobile && npx tsc --noEmit && npx eslint . --max-warnings=0 && npx jest` pass; at the
     repo root `npm run lint` and `npm run build` still pass; `npx expo run:ios` opens the tab shell in
     the Simulator.
2. **Sign in.** Sign in (email and password), Forgot password (redirect `two42://auth/callback`, then a
   Set password screen), Sign out (in More), session restored on launch, group switcher.
   - Check: against the local stack (`EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`), a seed member
     from `supabase/seed.sql` signs in, the app is killed and relaunched still signed in, switches group,
     and signs out. Unit tests cover the session store and the active-group store.
3. **Member screens.** Home with announcements and announcement detail; Calendar with upcoming events,
   event detail, RSVP if the web event page has it, and Add to calendar; Prayer with requests and Add
   request; Directory with members, tap to call, text or email; Profile and household, view and edit
   your own. Routes mirror the web: `/g/[groupId]/...`. Empty, loading and error states on every list.
   - Check: every screen loads seed data in the Simulator; screenshots of each saved to
     `mobile/screenshots/` (git-ignored) and attached to the PR, taken on an iPhone SE, a standard
     iPhone, the iPhone Duo unfolded (or the closest wide simulator Xcode offers, named in the PR) and
     an iPad, at default and the largest accessibility text size.
4. **Push in the app.** A short screen explaining notifications before the system prompt;
   registration and sign-out unregistration through `mobile/src/push/devices.ts`; Notifications screen
   in More with Event reminders and Announcements switches; tap routing per section 1.
   - Check: unit tests for the routing function (both kinds, missing fields, unknown kind); in the
     Simulator, `xcrun simctl push booted app.two42.mobile <payload.json>` with each kind opens the right
     screen. Real device delivery is checked later on TestFlight.
5. **CI.** `.github/workflows/mobile.yml`, path-filtered to `mobile/**`: type check, lint and Jest on
   `ubuntu-latest`. A macOS Simulator build job is optional in this run; add it if it passes.
   - Check: the workflow passes on the PR.

## 8. Pull request

- Branch from `main`; draft PR titled `feat(mobile): use two42 as an app on iPhone`.
- Body follows `.github/PULL_REQUEST_TEMPLATE/feature.md`, starts with `Closes T42-342` only if every
  acceptance item except TestFlight is met; otherwise `Part of T42-342`.
- Include the screenshots, the "Deviations from the plan" section, and a list of anything stubbed.
- Docs: add the `docs-not-needed` label unless you also add a page under `docs-site/content/docs/`.
- Do not merge.

## 9. After this run (not for the agent)

TestFlight needs, from the maintainer: Apple Developer Program enrollment, an Expo account and token,
the app record in App Store Connect with bundle ID `app.two42.mobile`, and an App Store Connect API
key. Then `eas build --platform ios --profile production` and `eas submit --platform ios` put the
build in TestFlight. Push delivery to a real phone also needs T42-341 merged and its secrets set.
