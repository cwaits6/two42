This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) — no local Xcode or Android Studio required. Run EAS CLI as `npx eas-cli@latest <command>`; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.config.ts` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## two42 rules for this app

- Stay inside `mobile/`; it never imports from the web app. Pure helpers copied from the web app live in `src/shared/` with their source path on the first line; `src/shared/copies.test.ts` fails when a copy and its owner differ, and a new copy needs a row there. It needs no line in `.github/workflows/mobile.yml`: the workflow watches `app/`, `components/`, `lib/` and `supabase/functions/_shared/` whole, so a change to an owner under them runs the checks that compare the copy, and a change under them alone starts no simulator job. Only an owner outside those folders needs its folder added to both `paths:` lists there.
- The values in the README's "Fixed values" table are shared with the backend. Don't change them.
- Log only through `src/log.ts` (a mirror of the web app's `lib/log`); lint refuses `console`. Never log a token, an address or anything a person typed.
- Never select `*` from `profiles` or read `profiles.email`: use `PROFILE_COLUMNS` (`src/data/profileColumns.ts`), `get_own_email()` and `profiles_directory`.
- Every screen reads and writes through `Backend` (`src/data/backend.ts`), so the fixture backend in `src/demo/` stays a drop-in for the CI simulator runs.
- Lay out from the window width (`useWide()`), never the device model; every touch target is at least 44 points and every text scales with the phone's text size.
- A change to the app's iOS entitlements (`ios.entitlements`, `associatedDomains`, or a config plugin that adds one) needs the Apple and EAS steps in the README's "Adding an iPhone capability" done before `ios-entitlements.json` is updated; never update the file just to make `iosEntitlements.test.ts` pass.
- Before the first push of a change that adds or changes a screen or a Maestro flow, run `npm run ios:check -- <groups>` (the flow groups that show the change: `setup` and the files in `.maestro/groups/`, described in the README's "Which flows run when") and fix what fails. Put its result in the pull request's description: the build path, the flows it ran, passed or failed, and the minutes it took. Once the commit is pushed and the tree is clean, run `npm run ios:check` with no group named (or `-- all`): that run posts the commit status **iOS simulator (local)**, which is the pull request's simulator result (the README's "The status it posts"). Never work around a refusal to post, and never post the status by hand.
- A new simulator flow group is new files only: the flow, `.maestro/groups/NN-<group>.txt` and `.maestro/paths/<group>.txt`, as the README's "Adding a flow group" describes. Never add a group by editing `.maestro/run-devices.sh` or `.maestro/run-devices.test.sh`; every other phone branch would conflict there.
- A pull request from a branch of this repository starts no Mac job on GitHub; `npm run ios:check` is its simulator run. The `ios-screenshots` label starts a GitHub run only on a fork's pull request, so don't add it unless the person you're working for asks for it.
- Expo SDK upgrades follow the README's "Upgrading the Expo SDK": one SDK at a time, a branch on each beta, shipped within 7 days of the stable release as its own store release.
