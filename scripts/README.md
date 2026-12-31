# scripts/

## `check-scheduled-jobs.sql` — did the last six hours of cron firings work?

Run by `.github/workflows/scheduled-jobs-check.yml` every six hours, at 03:30,
09:30, 15:30 and 21:30 UTC, in the `production-checks` environment, which holds
the production project's credentials and only `main` can use. It runs the
script from the newest release tag, the code production is running, not from
`main`. Each run covers every firing in the six hours
before it: the hourly `send-serving-reminders-hourly` job, the
`send-announcement-pushes` job's three firings at :00, :05 and :10 of each hour, the nightly
`clean-up-expired-data-nightly` job at 09:00 UTC, the
`send-event-reminders-daily` and `send-supper-reminders-daily` jobs at 15:00, 16:00 and 17:00 UTC and, on the
1st, the monthly serving broadcast. The workflow fails, and GitHub emails the maintainer, if a job
didn't run, a response wasn't a 200, or a firing's responses are missing. A 401
means the vault's `cron_service_role_key` matches none of the function's keys.

The rules live in `private.scheduled_jobs_check(_now)`, defined in a migration
so `supabase/tests/scheduled_jobs_check_suite.sql` can run them against made-up
firings; the script only calls it. The workflow runs it with `--read-only`,
as `supabase_read_only_user`, which may execute that function and nothing else
in `private`, so its token needs only Database read. It reads, and prints statuses and counts,
never return messages or response bodies, because the logs are public. `pg_net`
keeps responses for 6 hours, so the schedule can't be stretched; set
`scheduled_check.now` to check an earlier window by hand. The job names and
hours are copied from the cron schedules, so a schedule change needs a matching
change in the function.

## `ci/` — files GitHub redoes on a Renovate pull request

Renovate changes a version but cannot run the project's tools. The docs
site's "Checks on a pull request" page says which files GitHub makes again
and when the release bot commits them.

- `ci/phone-library-version.mjs` compares the `libphonenumber-js` release
  `package-lock.json` resolves for the web app with the one the edge
  functions name in `supabase/functions/_shared/phone.ts` and hold in
  `deno.lock`. With no option it prints them and never fails; `--check` fails
  on a difference, and is what a person runs; `--write` moves `phone.ts` to
  the web app's release and drops other releases from `deno.lock`, after
  which an unfrozen Deno run adds the new entries. It never writes
  `package.json` or `package-lock.json`.

  ```bash
  node scripts/ci/phone-library-version.mjs --check
  ```

- `ci/commit-generated-files.mjs` commits one set of files to a Renovate
  pull request's branch as the release bot, through the git database API. It
  is the only code that runs beside the bot's token. It refuses any file that
  is not one of its set's, a pull request Renovate did not open, and a fork;
  it commits nothing when the head already holds the files or has moved. The
  job runs **the base branch's copy**, so a change to this script is not
  exercised by the pull request that makes it: it takes effect once it is on
  `main`, on the next Renovate pull request.
- `ci/bot-commit-jobs.test.mjs` reads the two workflows and `renovate.json5`
  and fails when a job that holds the bot's key could start for a fork or run
  the pull request's code, or when a job that makes the files gains a secret.

## `release/` — release the website when the iPhone version is live

Five scripts the deploy workflows run. None takes a secret on the command
line, and each prints versions, tags and HTTP statuses only, because the logs
are public. The flow is described on the docs site's Deploy page ("Hold the
website for the App Store").

- `release/mobile-changed.mjs <from tag> <to tag>` prints `changed` when
  anything under `mobile/` differs between two release tags, else `same`. The
  line release-please rewrites in `mobile/app.config.ts` is ignored, since it
  differs in every release. **Deploy release** runs it to decide whether a
  release's website waits.

  ```bash
  node scripts/release/mobile-changed.mjs v0.39.0 v0.40.0
  ```

- `release/app-store-live.mjs` is run by
  `.github/workflows/app-store-release.yml` every 15 minutes, and when the
  relay at `/api/release/app-store` receives Apple's webhook, in the
  `production-checks` environment. It asks the App Store Connect API which
  iPhone version of this app is live (the app id is
  `submit.production.ios.ascAppId` in `mobile/eas.json`), reads the version
  production's website runs from `/api/version`, and starts **Deploy release**
  with `part: web` for the newest release tag whose `mobile/` matches the live
  version. The rules are in `decide()`: nothing without a matching tag, never
  an older release, nothing while a deploy run is queued or running, and one
  release per tag. It does nothing unless `APP_STORE_GATE` is `on`.
- `release/backend-deployed.mjs <tag>` passes when the last **Deploy release**
  run that deployed migrations and edge functions succeeded and was for that
  tag or a newer one. A `part: web` run starts with it, so a release whose
  function deploy failed does not get its website.
- `release/site-starts.mjs <deployment address>` opens the deployment's sign-in
  page in a real browser and fails unless the page starts. **Deploy staging**
  and **Deploy release** run it on the new deployment before people get it.

  ```bash
  node scripts/release/site-starts.mjs https://<deployment>.vercel.app
  ```

- `release/play-promote.mjs <version>` moves the Android build named for a
  version from Google Play's internal testing track to production. The
  workflow runs it only when `GOOGLE_PLAY_RELEASE` is `on`, which it is not
  yet. It has not run against a real Play account.

## `check-live-message.mjs` — does a row reach another member's device live?

Runs against a **local** stack with the seed applied (it refuses any other
host). Two seeded members of one group each register a device, and the
receiver opens their own private realtime channel, `messages:<profile_id>`;
one device sends a row in the group's chat and the script fails if the other
has not been told and fetched the same bytes within a second. It also checks
that the server gave the row a later sequence number, that the broadcast
carries the conversation id and the sequence number and nothing else, that
someone outside the group is refused the receiver's channel and told nothing
on their own, and that a broadcast a client sends itself is refused by the
server, over the socket and over REST, and reaches nobody. Other
people may send in the same chat meanwhile: every check follows the sequence
number this run's send returned.

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY='YOUR_LOCAL_PUBLISHABLE_KEY' \
  node scripts/check-live-message.mjs
```

Replace the text inside the quotes with the local stack's publishable key. The
bytes it sends are random, standing in for ciphertext: nothing in the script
encrypts. If the **Messages** setting is off, the script signs in as the seeded
church admin to turn it on for the run and puts it back afterwards; it removes
the two devices it registered, and the rows it sent stay with no sender. pgTAP
cannot cover this: `messages_realtime_suite.sql` proves the policy, and only a
running Realtime service proves delivery.

## `rekey-storage-objects.mjs` — one-time legacy storage re-key

Moves pre-CWA-57 storage objects onto the org-partitioned key layout
(`<org_id>/<kind>/<entity_id>/<file>`) and updates the matching URL column
(`profiles.avatar_url`, `family_units.photo_url`,
`family_members.avatar_url`) in the same pass. An operator runs it once,
post-deploy, per environment:

```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SECRET_KEY=<service key> \
node scripts/rekey-storage-objects.mjs            # dry run — prints the plan
node scripts/rekey-storage-objects.mjs --apply    # actually moves
```

`SUPABASE_SERVICE_ROLE_KEY` is accepted as a fallback for
`SUPABASE_SECRET_KEY`. `SUPABASE_URL` must be the host the **app** writes
into its URL columns (`NEXT_PUBLIC_SUPABASE_URL`) — a pre-flight check reads
one stored URL per table and aborts before mutating anything if the two
disagree, because every move would otherwise succeed while every URL update
matched nothing.

It is deliberately **not** a migration: Supabase Storage keys the physical
blob by `bucket/name`, so a SQL `UPDATE storage.objects SET name = …` would
rename the DB row, orphan the blob, and 404 every public URL. The Storage
`move()` API — HTTP-only — is the single operation that moves both.

Idempotent: keys already on the org-partitioned layout are skipped, so a
re-run after a partial failure continues where it stopped. "Starts with a
UUID" is deliberately **not** the test — the original profile-avatar layout
was `<profile_id>/avatar.jpg`, whose first segment is also a UUID; the check
requires a known `<kind>` second segment as well (`scripts/rekeyPlan.mjs`,
unit-tested in `scripts/rekeyPlan.test.mjs`). The org id is derived from the
`organizations` table; if more than one org exists the script refuses to
guess and requires `--org <uuid>` (legacy keys carry no org marker — they can
only have belonged to the org that predates partitioning). Until it runs,
legacy objects keep rendering (public buckets serve reads without consulting
RLS) but cannot be deleted or overwritten by any client — see
`docs/security/tenancy-model.md` ("Storage tenancy").

## `encrypt-prayer-requests.mjs` — convert prayer requests to sealed text

Seals every plaintext `prayer_requests.body` into `body_ciphertext`, replaces
each anonymous request's `author_id` with its keyed hash, and, during a key
rotation, moves text and hashes onto the current keys. The keys live outside
the database, so no migration can do it. Dry run by default, `--apply` to
write, `--org <uuid>` for one church; rerunnable, and it never sets
`updated_at`. It imports `lib/prayer/crypto.ts` (planning) and
`lib/prayer/backfill.ts` (the guarded write) directly under Node's type
stripping, which prints a `MODULE_TYPELESS_PACKAGE_JSON` warning. Usage,
rotation and what losing a key means:
[`docs/security/prayer-encryption.md`](../docs/security/prayer-encryption.md).

## `reseal-records-keys.mjs` — re-seal church records keys after a rotation

Re-seals every church's church records read key and write key under the
current `RECORDS_KEY_SECRET`, opening each with the secret its envelope names
(`RECORDS_KEY_SECRET` or `RECORDS_KEY_SECRET_PREVIOUS`). Dry run by default: one
line per key, by church id and provider, as `reseal`, `noop` or `unopenable`.
`--apply` writes, each update guarded on the value it read; rerunnable. It
exits non-zero while any key is unopenable, and never prints a key. It imports
`lib/integrations/records/reseal.ts` and the shared
`supabase/functions/_shared/records-crypto.ts` directly under Node's type
stripping, which prints a `MODULE_TYPELESS_PACKAGE_JSON` warning. The rotation
steps are under "Rotating the records secret" on the docs site's Environment
variables page (`docs-site/content/docs/run/environment.mdx`).

## `check-service-role-org-scope.mjs` — the service-role tenancy guard

Service-role Supabase clients carry `BYPASSRLS`, so the `.eq("org_id", …)`
filters on their query chains **are** the tenant boundary — the isolation
policies pgTAP verifies do not constrain them at all. Until this guard, those
filters were enforced by review alone: deleting one produced no type error, no
build failure, and no test failure, and is behaviorally invisible while
exactly one organization exists.

The guard runs as the blocking `Service-role org_id guard` CI job. Run it
locally:

```bash
npm run guard:tenancy
```

It parses every `.ts`/`.tsx` file under `app/` and `lib/`, and every `.ts`
file under `supabase/functions/` (entry points and `_shared/`, not the Deno
tests), with the TypeScript compiler API (syntax-only — no type-checker, well
under a second) and walks each `supabase.from("table")…` and
`supabase.rpc("name", …)…` chain to its root to decide which client it runs
on. Name-matching is deliberately avoided: `supabase` is a service-role
binding in some files and an authenticated one in others.

### The tiers

| Tier | Applies to | Escape hatch |
|------|------------|--------------|
| A | The email fan-out chains (feedback admins, serving broadcast, leader cancel notices, the event reminder job's event read, the message report email to church admins, a host's message about an event, the notice about a changed event), pinned by file + table or `rpc` in `FANOUTS` | **None** — see below |
| B | Every other chain rooted at a `createServiceClient()` binding | `// org-anchor: <reason>` |
| C | Chains rooted at a `SupabaseClient`-typed parameter of an exported `lib/` function | None for `.from()` chains; an `.rpc()` call that *is* the org resolver may carry `// org-anchor: <reason>` |
| edge | Every chain in `supabase/functions/` (entry points and `_shared/`), whatever its root | `// org-anchor: <reason>`; the `organizations` tenant root is exempt |

Tier C is a deliberate over-approximation: a `lib/` helper that *can* receive
a service client must scope unconditionally, which is what lets the guard
avoid call-graph analysis. A `.from()` chain there can always take an
`orgId` from its caller, so it gets no escape hatch. An `.rpc()` call whose
contract has no org parameter — `app_request_org_id()` in `lib/org.ts`, which
derives the org from the principal — has nothing
to scope on, so the marker is the only truthful mechanism for it.

The edge functions run on the service key by construction, so there is no
authenticated client to distinguish from: every chain under
`supabase/functions/` is collected regardless of its root and must carry an
explicit `.eq("org_id", …)` (bound from the `listActiveOrgs()` /
`forEachOrg()` iteration), an explicit `org_id` on insert, or an
`org_id`/`_org_id` argument on an `.rpc()` call. The one exemption is the
tenant root: `organizations` has no `org_id` column, and `listActiveOrgs()`'s
enumeration of it is the deliberate full-tenant read. There is no allowlist
on any tier — every exception is named in the file it excuses.

### Why Tier A has no escape hatch

The fan-out surfaces push one org's data to third parties, and email cannot
be recalled. An unscoped read there does not leak a render — it mails another
org's members. The feedback fan-out bug already reached `main` once, which is
why these chains are pinned by name: if one goes missing or gains an
`// org-anchor:` marker, that is itself a failure, not an excuse.

### Adding an `// org-anchor:` marker

A handful of chains are *legitimately* unscoped — the row they fetch is what
resolves the org in the first place (a signup token, a subscription token, an
invite). Each one must be named in code:

```ts
// org-anchor: signup_token resolves the org; org_id is unknown until this
// row returns it (docs/security/service-role-inventory.md).
const { data: row } = await supabase
  .from("access_requests")
  .select("id, org_id")
  .eq("signup_token", token)
  .maybeSingle();
```

The reason text is mandatory — a bare `// org-anchor:` is rejected. Every
marked chain must fail closed when the lookup misses, scope every subsequent
query to the resolved row's `org_id`, and have a row in
[`docs/security/service-role-inventory.md`](../docs/security/service-role-inventory.md)
(the guard separately keeps that inventory in sync with the actual
`createServiceClient()` call sites, including the counts in its headings).

The analyzers are exported and unit-tested with fixture sources in
`scripts/check-service-role-org-scope.test.mjs` (each check has a passing and
a failing fixture); the scan itself only runs when the script is the entry
point.

### `.rpc()` calls and nested embeds

`.rpc("name", args)` calls are collected and classified exactly like
`.from()` chains. The predicate for an RPC is an `org_id` or `_org_id`
property on its args object (the repo's SQL-function argument convention —
`email_quota_consume(_org_id, _n)`, `org_email_domain_claim(_org_id, …)`). A
call with no such property needs a reasoned marker, as
`provision_organization()` (which creates the org) and `serving_signup_apply()`
(which re-derives the org from the `teams` row) carry. Only plain and
shorthand properties are recognised — a spread or a computed key is not seen
through, which fails toward reporting rather than silence.

`.select()` strings are checked for PostgREST embed syntax
(`relation(cols)`, with an optional `alias:` and `!fk_hint`). An embed is
only as safe as its parent's own scoping, so a chain that embeds a nested
relation and carries no org predicate or marker fails with a message naming
the embed. It is the same requirement as any other chain on that tier, worded
so the reviewer sees why the embed specifically is implicated; a scoped
parent passes as before.

### The non-AST checks

The same command also enforces:

- **Cross-org assertion pins** — the two signed-link surfaces read the
  profile row unscoped *on purpose* so a cross-org pairing is rejected
  explicitly, and the household link-member route compares the caller's org
  to the target row's as defence in depth; the guard pins each rejection (and
  its distinctive denial log) to exactly one occurrence per file, so deleting
  one fails CI.
- **Seeded-UUID sweep** — no tracked file outside a named, commented
  exclusion list may hardcode the retired default-org UUID. The default is
  in-scope: new files are swept unless the list says why not.

## `check-profile-email-reads.mjs` — no request-client read of a person's email

The app does not read `profiles.email` on the request client. Client roles
hold no `SELECT` on the column, so PostgREST refuses the whole request
(`42501`) when any part of it touches the column: `select("*")` on `profiles`
is such a request, and so is an embedded `profiles(*)` on another table. This
check keeps such a read out of the app before it fails at run time. It runs
second in `npm run guard:tenancy`, in the same blocking CI job, and fails on
each of these through the request client in `app/`, `components/` and `lib/`:

- a `profiles` select of all columns: `"*"`, or a bare `.select()` after an
  insert, update, upsert or delete;
- a `profiles` select that names `email`;
- a filter or ordering on `profiles.email`, including inside an `.or()` string
  and through `.match()`, with the name quoted or cast or not. Every term of
  a comma-separated ordering is read (`.order("first_name,email.desc")`);
- an embedded `profiles(…)` on any table, at any depth, with `*` or `email`
  inside it;
- a filter or ordering on an embedded `profiles.email`, reached by the table
  name (`.eq("profiles.email", …)`), by an alias the select gives the embed
  (`.eq("author.email", …)`), or by `referencedTable` / `foreignTable`
  (`.order("email", { referencedTable: "profiles" })`);
- an argument it cannot read: a select argument on any chain, and a filter or
  ordering argument on a chain that reads `profiles`, as its table or through
  an embed. It resolves a string literal, a template whose substitutions are
  constants, and a constant, either the nearest enclosing declaration of its
  name or one exported from a directly imported file. A filter column held in
  a `let`, a parameter or a function's result, a `.match()` object held in a
  variable and an options object that is not written in place all fail closed.
  A template `.or()` string may take a substitution as a value
  (`` `first_name.ilike.%${q}%` ``), never where a column name goes: at the
  start of the string, or straight after a comma or an opening parenthesis.

Every builder method is read as a filter except the ones known to name no
column (`limit`, `range`, `single` and the like), so a filter method the check
has never heard of is still judged.

Which client: a chain is on the service client when the nearest enclosing
declaration of its root is a variable whose every value is a
`createServiceClient()` call, or a function parameter that every call site in
the scanned files fills with such a binding (directly, or through another
function's parameter that is itself always filled with one). Those chains are
skipped, because the service-role guard above already demands their `org_id`.
Every other chain is judged as a request-client read: a name bound to the
request client in the function at hand, whatever another function in the file
binds it to; a root that is a property (`gate.supabase`), `this`, a
destructured name or an import; and a helper with no call site, since its
client cannot be proven. A variable given anything else by any kind of
assignment, and a parameter assigned inside its function, are request clients
too. A table that is not known text is judged as `profiles` when the chain
selects or writes, which a query always does and `Array.from()` or a storage
bucket does not.

A query builder held in a variable (`let q = supabase.from("profiles")…;
q = q.eq(…)`) is read together with the calls made on that variable in the
function that builds it. A second variable given the builder or a chain on it
is followed too, through a cast, parentheses, `!`, a ternary and `??`.

There is no marker and no exemption list. Select `PROFILE_COLUMNS` from
`lib/profileColumns.ts`, or name the columns, and read an address through
`get_own_email()`, `admin_member_emails()` or `profiles_directory`.

Known limits. No scanned file uses any of these shapes, and the check does not
see them:

- An embed written through a foreign key column instead of the table name
  (`author:created_by(*)`) is not recognised as a `profiles` embed, in a
  select or in a filter on it.
- A query builder handed to another function, returned, or stored on an object
  is read only as far as the chain that built it. Held builders are matched by
  variable name inside one function.
- A method reached without a dot: `c["from"](…)`, `q["select"](…)`,
  `const { from } = c`.
- A helper's callers are found by its name, as calls. One passed by reference
  (`const g = h`, `.map(h)`) is not counted as a call site, and two helpers
  with the same name share their call sites.
- A `var`, or a function declaration, that shadows a client's name is not seen
  as a declaration.

Tested with fixture strings in `scripts/check-profile-email-reads.test.mjs`.

## `check-passkey-secret.mjs` — no website code asks a passkey for a secret

A passkey can hand a page a secret through the WebAuthn PRF extension, and that
secret opens a person's Messages backup. The website never needs it, so this
check fails when website code names it, whatever for. Run it with
`npm run guard:passkeys`; on a pull request it is a step of the required
**Lint** job.

It reads the syntax tree of every tracked script in `app/`, `components/`,
`lib/` and `public/`, and the `.ts` files at the root, and prints the file and
line of each identifier, property name or string that equals `prf`,
`hmac-secret`, `hmacCreateSecret` or `hmacGetSecret`, in any case. Comments
don't count, test files are skipped, and there is no marker to opt out with.
Ordinary passkey sign-in, and adding a passkey, pass.

What it can't see:

- code in packages from `node_modules`;
- a name built while the page runs, or one inside a longer string, such as JSON;
- options a server sends, which the page passes on without naming them;
- the phone apps, which it does not read.

It reads the files git tracks, so `git add` a new file before trusting a pass.
It checks this repository unless it is given another directory, which is how
`scripts/check-passkey-secret.test.mjs` runs it on samples. The limits it
belongs with are in [`docs/security/page-limits.md`](../docs/security/page-limits.md).

## `brand/render-link-preview.mjs` — the link-preview image

Renders `app/opengraph-image.png` and `app/twitter-image.png`, the image a
chat app shows for any two42 link: `public/brand/two42-wordmark.svg`,
unchanged, centered on Warm Paper at 1200×630. Next.js serves both files for
every route. The build does not run the script; run it by hand after the
wordmark changes and commit the output. `lib/linkPreview.test.ts` checks the
committed files.

```bash
node scripts/brand/render-link-preview.mjs
```

## `check-workflow-permissions.mjs` — can every called workflow start?

A job that calls a workflow in this repository (`uses: ./.github/workflows/<file>.yml`) must grant at least the permissions that each job in the called file asks for. GitHub checks this before a run starts, skipped jobs included, and refuses the whole run as "startup failure" when one asks for more. The TestFlight workflow runs only on a release or by hand, so a mismatch there reaches `main` without a pull request ever seeing it; the 0.41.0 release build was lost that way.

`scripts/check-workflow-permissions.test.mjs` runs the check on `.github/workflows/` in the **Unit tests** job, so a mismatch fails the pull request that makes it. To run it by hand:

```bash
node scripts/check-workflow-permissions.mjs
```

A caller with no `permissions` at job or file level runs with the repository default, which the check cannot see, so it skips that call.

## `ci/hold-watch/` — does every held-back version have a watcher?

`renovate.json5` holds some versions back until something else is ready. A hold is a package rule with `allowedVersions`, or a key of `constraints`. `ci/hold-watch/holds.mjs` lists each hold with the range it expects and what its watcher reads; `.github/workflows/hold-watch.yml` runs the watchers each Monday and opens one issue for a hold when its reason is gone.

`ci/hold-watch/check.test.mjs` reads `renovate.json5`, that list and the workflow in the **Unit tests** job. It fails when:

- `renovate.json5` has a hold that no entry in `holds.mjs` names. The message names the packages and the rule's description.
- A hold's range in `renovate.json5` differs from the range its entry names.
- Only some rules of a hold with several are left.
- The comment above a hold does not say `<id>: watched by .github/workflows/hold-watch.yml`.
- The workflow loses its Monday schedule, its run by hand, a job or the watcher step.
- A job that installs or builds a newer version (`probe-npm`, `probe-otel`) has more than `contents: read`, reads a secret or a token, or can save a cache.
- A probe job stops giving its result as a job output, or the job that opens issues stops reading it.
- The job that opens issues runs or uses anything but `ci/hold-watch/run.mjs`, checkout and setup-node, or the files it runs import anything outside Node and that folder.

An entry in `holds.mjs` whose hold has left `renovate.json5` is not a failure, so lifting a hold and removing its entry can be two pull requests. A rule with `enabled: false` is not a hold.

`renovate.json5` is read as JSON with comments and trailing commas. Unquoted keys or single-quoted strings fail the check.

To see what each watcher reads and what it would open, without a token:

```bash
node scripts/ci/hold-watch/run.mjs --dry-run                       # every hold
node scripts/ci/hold-watch/run.mjs --dry-run --hold=eslint-10-guard
GH_REPO=cwaits6/two42 node scripts/ci/hold-watch/run.mjs --dry-run # also read the issues already opened
```

A dry run opens nothing. It skips the npm and OpenTelemetry holds, whose verdicts come from the probe jobs. `node scripts/ci/hold-watch/probe-npm.mjs` runs the npm probe in a temporary folder. `probe-otel.mjs` installs the newest OpenTelemetry family into the checkout and builds it, so leave it to the workflow.

How to add a hold with its watcher: [Checks on a pull request](../docs-site/content/docs/develop/ci.mdx), "Held-back versions and their watchers".

## `ci/expo-versions-*.mjs` — the weekly pull request with the versions Expo supports

The two halves of `.github/workflows/mobile-expo-versions.yml`. What the job does for the maintainer is on the docs site, under "Checks on a pull request".

- `ci/expo-versions-prepare.mjs` runs in the job with no secret and no write access. It installs the phone app, runs `npx expo install --fix`, takes Expo's own check (`npx expo install --check`) as the proof that the versions moved, because the tool exits non-zero after it installs when it cannot add a moved package's config plugin to `app.config.ts`, renames every moved patch and tests them together, holds a package back (with Expo's `expo.install.exclude`, in the runner's copy only) when its patch does not apply, installs the final files from nothing, stops if any file other than the package list, the lock file and a renamed patch changed, compares Renovate's list with Expo's, and writes the files and a `report.json` to `OUT_DIR`. The report names each config plugin the tool offered.
- `ci/expo-versions-pr.mjs` runs beside the release bot's token and imports only Node's own modules. It treats everything in `FILES_DIR` as untrusted: `package.json` may differ from `main` only in dependency versions, every lock file entry must come from the npm registry, a patch may change its name and never its bytes, and the report's fields must match fixed patterns. It works out the moved packages itself, reads the patched behaviors from `mobile/patches/behaviors.json` on `main`, counts a commit on the branch as a person's unless the bot is its author and committer and GitHub signed it, makes one signed-off commit on the run's `main` commit through the git database API, and opens, updates or closes the pull request. On a re-run (`RUN_ATTEMPT` above 1) it first reads where `main` is, and stops with nothing committed when `main` has moved from the run's commit. It fails the run last, after the pull request work, for a difference between the two lists, a moved patched package with no written behavior, or a branch with a person's commit and no open pull request.

Both are tested in the **Unit tests** job (`ci/expo-versions-*.test.mjs`), with a stand-in for the commands and for GitHub. To see what a run would do, without a token and without a commit, run the first half in a throwaway clone; it changes `mobile/package.json` and the lock file in place:

```bash
OUT_DIR=/tmp/expo-versions node scripts/ci/expo-versions-prepare.mjs
```

## `start-supabase-stack.sh` — the CI jobs' stack start

The `Playwright boundaries` job in `.github/workflows/test.yml` and the weekly
scan in `.github/workflows/zap-weekly.yml` call this in place of
`npx supabase start`, and pass their `-x` lists through. A start that
fails on a host port bind logs the socket holders (`ss -ltnp`, then every TCP
socket using that port, in any state), emits a `::warning::` so the retry shows
in the run's annotations, runs `supabase stop --no-backup`, and starts once more.
Any other failure exits with the start's own status, with no retry. Tested
against sample outputs in `scripts/start-supabase-stack.test.mjs`.

It is for a job's ephemeral stack only. Never run it locally: the stop would
take down the shared stack.
