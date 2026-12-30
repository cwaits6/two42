# AGENTS.md

Guidance for AI agents working in this repo, whatever the tool — interactive sessions and autonomous Archon workflow runs alike. This file holds the rules; `CLAUDE.md` only imports it. For the phone app, read [`mobile/AGENTS.md`](mobile/AGENTS.md) too.

## Project

Next.js + Supabase app for a church small group, deployed on Vercel. Open source. Releases are automated with release-please on conventional commits.

## Database — hard rules

- **Never touch the remote Supabase project.** No `supabase db push`, no `supabase functions deploy`, `secrets` or `config` commands (those have no local target and always act on the linked project), no `--remote` on any `supabase` command (nor the older `--linked`, `--project-ref`, or a `--db-url` that is not local), no direct remote connections. Run the CLI as `npx supabase`, the version pinned in `package.json`: its database commands target the local stack unless told otherwise, and a globally installed older CLI's do not. The CI/CD pipeline is the sole owner of remote schema state.
- **Never run `supabase db reset`.** It wipes local test data. To apply pending migrations locally:

  ```bash
  npx supabase migration up
  ```

- The local Supabase stack (API `:54321`, Postgres `:54322`, Studio `:54323`) is a **single shared instance** used by every worktree and parallel agent session. Never stop, restart, or reset it.
- Migrations are timestamped SQL files in `supabase/migrations/`. Keep them additive. Two open branches may add migrations at the same time:
  - Each branch builds and tests on its own local database: a separate stack in a directory `<dir>` outside the repo, with its own `supabase/config.toml` (its own `project_id` and ports) and a copy of the branch's `supabase/migrations/` and `supabase/seed.sql`. Start it with `npx supabase start --workdir <dir>`. Run its pgTAP suites against its container, `supabase_db_<project_id>`, not `supabase_db_small-group-hub`. Do not apply a branch's migrations to the shared local stack.
  - Branches with migrations merge one at a time.
  - If `main` gets a new migration before a branch merges, rebase the branch. Rename its migration so that it sorts last. Copy the rebased `supabase/migrations/` into `<dir>` again, then rebuild the branch's database: `npx supabase stop --workdir <dir> --no-backup`, then `npx supabase start --workdir <dir>`. These commands act only on that stack. Regenerate `lib/supabase/database.types.ts` from it: `npx supabase gen types typescript --local --schema public --workdir <dir> > lib/supabase/database.types.ts`. Run its pgTAP suites again. Wait for CI to pass again before the merge.
  - If your task needs a schema change and two other open PRs already add migrations, flag it. Do not start a third.

### Changing something an installed app uses: add, move, remove

Phone app versions stay installed for months and all talk to the same database and API. A table, column, function or API route that a released app version uses changes in three steps, each its own PR and release:

1. **Add** the new one alongside the old. The old one keeps working, and is marked deprecated in a SQL `comment on` and in the table in [`docs/contributing/database-changes.md`](docs/contributing/database-changes.md).
2. **Move** the web app and the next app version to the new one. Older app versions keep using the old one, so the server keeps both in step.
3. **Remove** the old one in a later PR. That same PR raises `lib/appVersion/minimum.json` to the first app version that no longer uses it; an app below the minimum shows only the update screen.

Example: to replace `events.location` with `place_name` and `place_address`, 0.41.0 adds the two columns and a trigger that fills them, 0.42.0 moves the web and the app to them, and a later release drops `location` and sets the minimum to `0.42.0`.

- **Only a removal PR changes `lib/appVersion/minimum.json`.** A release that removes nothing never raises it, so nobody sees the update screen for an ordinary release. Never lower it, and never set it above a version already in the stores.
- **A removal PR states in its Schema change section** that it raises the minimum, or why no supported app version uses what it removes.
- Search `mobile/src/` for the name before removing or renaming anything the app can reach. Changing a column's meaning or tightening a check breaks an installed app the same way.

### Multi-tenancy (`org_id`)

`org_id` is the enforced tenant boundary. `supabase/tests/schema_tenancy_lint.sql` hard-fails CI on each of these, so they are structural requirements for every migration, not style preferences:

- **Every new table gets `org_id uuid not null default public.app_current_org_id()`** — the DEFAULT is fail-closed: no authenticated principal resolves NULL, which violates NOT NULL rather than guessing a tenant.
- **Every org-owned table gets the restrictive isolation policy** (`as restrictive ... using (org_id = (select public.app_request_org_id()))`). Both helpers resolve the principal's org; `app_request_org_id()` is kept as the policy-facing name and is NULL for anonymous requests, which resolve an org only through a token row read on the service client. It is the isolation floor; permissive policies compose on top as `ORG AND (arms)`, never `(ORG AND arm1) OR arm2`.
- **No bare `using (true)` / `with check (true)`** on an org-owned table.
- **Every FK into an org-owned parent is composite** — `(col, org_id) references parent(col, org_id)`. `on delete set null` must name the FK column explicitly, e.g. `on delete set null (calendar_id)`, or it will try to null `org_id` too.
- **Wrap helper calls in RLS policy expressions as `(select public.helper())`** so the planner evaluates them once per statement (InitPlan). This repo has regressed on it twice. The rule is about policy expressions — inside SECURITY DEFINER function bodies the bare call is fine.
- **Every `createServiceClient()` query against an org-owned table filters on an `org_id` derived from an already-validated anchor** — the token row, the HMAC-validated group row, the caller's own RLS-scoped profile, or `app_request_org_id()` resolved through the cookie-bound request client (`await createClient()`, never the service client). Never a constant, never an org id read off the request body. The tenant root is the one exception: `organizations` carries no `org_id`, so a service-role read of it filters `id` against an org id that came from those same validated anchors (e.g. `lib/email/identity.ts` filters `.eq("id", orgId)` on an `orgId` its caller already holds) — never an id taken straight off the request body. Service-role clients carry `BYPASSRLS`, so the explicit filter *is* the tenant boundary on these surfaces. `schema_tenancy_lint.sql` cannot see it — but `scripts/check-service-role-org-scope.mjs` can, and does: it runs as the **blocking** `Service-role org_id guard` CI job. Run it locally before pushing, it takes under a second:

  ```bash
  npm run guard:tenancy
  ```

  Call sites and their org anchors: [`docs/security/service-role-inventory.md`](docs/security/service-role-inventory.md).

- **The guard has three tiers, and tier C catches code that never mentions the service client.** Full description in [`scripts/README.md`](scripts/README.md):
  - **Tier A** — the email fan-out chains, pinned by file + table. **No escape hatch**: an unscoped read there mails another org's members, and email cannot be recalled.
  - **Tier B** — every other chain rooted at a `createServiceClient()` binding. Escape hatch: an `// org-anchor: <reason>` comment on the chain, for the row that *resolves* the org (a signup token, a subscription token, an invite).
  - **Tier C** — chains rooted at a `SupabaseClient`-typed **parameter** of an exported `lib/` function. This is the one that surprises people: such a parameter is untyped as to privilege, so a caller can hand in a service client and every query in the helper becomes cross-tenant. It applies even when the function is only ever called with the cookie-bound request client today, and "RLS is the boundary" is **not** an answer to it — resolve a validated `orgId` in the caller and pass it in. No escape hatch for `.from()` chains; there is no exemption list. An `.rpc()` call on this tier that *is* the org resolver (`app_request_org_id()`) may carry a reasoned `// org-anchor:` marker, since it has no org to pass.
  - `app_request_org_id()` is an approved anchor because it is the same value the RLS `WITH CHECK` evaluates: an authenticated principal always resolves to their own org, and an anonymous request resolves NULL — no header names an org. **Fail closed on both failure modes** — an RPC error *and* a NULL result must each log and take the route's already-unavailable path (redirect, or an "unavailable" render), never a fallback org.
  - The one exception to the filter rule: the initial token lookups in `app/api/auth/setup-account/route.ts` and `app/api/auth/verify-token/route.ts` (`signup_token`), `lib/groups/inviteLookup.ts` (for the join page and `GET /api/join/[token]`) and `app/api/join/[token]/route.ts` (the `group_invites` row, the latter inside `group_invite_redeem()`), `lib/households/inviteLookup.ts` (for the household join page and `app/api/family-invites/preview/route.ts`), `app/api/family-invites/request/route.ts` and `app/api/family-invites/join/route.ts` (the `family_invites` row), `app/api/supper-club/feed.ics/route.ts` (the `supper_feed_tokens` row), and `app/api/auth/member-invite.ts` (the `member_account_requests` row, by the hash of a setup token sent to a member without an account) cannot be org-scoped, because that row is what resolves the org. Each fails closed when the lookup errors or yields no row — both take the same generic invalid path — and every subsequent operation scopes to the resolved row's `org_id`. A new unscoped lookup needs that same shape and a row in the inventory.
- **A `SECURITY DEFINER` function that writes an org-owned table is a tenant boundary of its own.** It bypasses RLS, so the org checks in its body replace the isolation policy — the `SECURITY DEFINER`/`org_id` lint check only proves the source mentions `org_id`. Resolve the org from a server-owned row (the `teams` row, `auth.uid()`'s profile, `app_request_org_id()`), **never from a caller parameter**; assert every other row carries that same `org_id` before writing; `set search_path = ''` and schema-qualify everything; `revoke execute … from public, anon` and grant only the roles that need it. Document the function in `docs/security/service-role-inventory.md` in the same PR, the same as a new service-role client. Reference implementation: `supabase/migrations/20260803010000_serving_signup_rpc.sql`.

Three rules in this section have **no lint behind them** and so need the most care:

- **Storage object keys are org-partitioned, and nothing checks it.** `storage.objects` has no `org_id` column, so the first path segment of the key is the tenant boundary: `<org_id>/<kind>/<entity_id>/<file>` (CWA-57). Build every key with `relObjectPath()` from `lib/storage/paths.ts` and upload/delete only through `uploadImage()` / `deleteImage()` in `lib/storage/upload.ts`, which resolve and prefix the org per call, or on the server with no session `removeAvatarObjects()`, `removeMessagePhotoObjects()`, `removeReportPhotoObjects()`, `removePendingEventPhotos()`, `removePendingTeamFiles()` and `removeTeamFile()` in `lib/storage/delete.ts`, which refuse a key under another org. Message photos are the exception to the upload rule: `uploadImage()` re-encodes to JPEG and takes only the `avatars` and `event-images` buckets, while `message-photos` holds ciphertext as `application/octet-stream`, so no web helper uploads there and the phone app will upload directly, with the key built by `relObjectPath()` / `orgObjectPath()` in `mobile/src/shared/storagePaths.ts` and the bucket's storage policies checking every segment of it. Report photos are the second direct phone upload: readable JPEG copies in the `report-photos` bucket under the `reports` kind, built and checked the same way, an event's cover photo is the third, in `event-images` under the `events` kind, and a team's PDF is the fourth, in `team-files` under the `teams` kind, which the web uploads directly too, through `uploadTeamPdf()` — a call site that reaches `supabase.storage.from(…)` directly can produce an un-prefixed key that no policy, lint, or type error catches. `schema_tenancy_lint.sql` is hard-scoped to `schemaname = 'public'` and never sees the `storage` schema; `check-service-role-org-scope.mjs` flags a `.storage.from(` chain only when it is rooted at a service client, and never checks the key. Grep `.storage.from(` when reviewing a change that adds an upload surface, and add the matching `<kind>` to `STORAGE_KINDS` plus a policy arm in the storage migration and to the keys `delete_person()` collects (`photo_keys` for the `avatars` bucket, `message_photo_keys` for `message-photos`, `report_photo_keys` for `report-photos`). The `teams` kind is left out of `delete_person()` on purpose: a team's PDFs stay when the person who added them goes. Details: [`docs/security/tenancy-model.md`](docs/security/tenancy-model.md) ("Storage tenancy").
- **Edge-function service-role code enforces `org_id` itself.** The guard above also scans `supabase/functions/` (entry points and `_shared/`): every `.from()` and `.rpc()` chain there must carry an explicit `org_id` predicate, `org_id` on insert, or `org_id`/`_org_id` RPC argument, or a reasoned marker — only the `organizations` tenant root is exempt. It proves the predicate is present, not that the bound value is the right org. The cron edge functions run with the service key, which carries `BYPASSRLS`, so the isolation policies above do not constrain them at all. Iterate tenants with `listActiveOrgs()` / `forEachOrg()` from `supabase/functions/_shared/orgs.ts`, and put an explicit `.eq("org_id", …)` on **every** query and an explicit `org_id` on every insert. Nested PostgREST embeds are the one exception — they are reached by FK traversal from an already-org-filtered parent, and composite `(col, org_id)` FKs mean the traversal cannot leave the tenant — but that only holds if the parent is filtered. Neither `schema_tenancy_lint.sql` (which never sees TypeScript) nor `deno-test` (which does not exercise query bodies) can detect a wrong filter value: the guard fails a dropped `org_id` predicate, but a predicate bound to the wrong variable passes it. Review every `.from(` and `.rpc(` for the value it binds when a change lands here.
- **Realtime topics are gated by policies on `realtime.messages`, and nothing checks them.** The table is outside `public`, so neither the lint nor the guard reads its policies; `supabase/tests/messages_realtime_suite.sql` is the proof. The Realtime service checks a channel only when it is joined, so a topic must never stand for something a person can lose access to: Messages broadcasts to each reader's own topic, `messages:<profile_id>`, and the trigger chooses the readers on every insert. A new private topic needs its own policy arm there and its own cases in that suite, and a broadcast carries ids, never content. Details: [`docs/security/tenancy-model.md`](docs/security/tenancy-model.md) ("Messages").

Full rationale, the helper inventory, and the deviations register: [`docs/security/tenancy-model.md`](docs/security/tenancy-model.md).

### Edge functions

- Source lives in `supabase/functions/`; shared, unit-testable modules in `supabase/functions/_shared/`. Run the checks locally before pushing:

  ```bash
  export DENO_NO_PACKAGE_JSON=1
  deno check --lock=deno.lock --frozen supabase/functions/_shared/*.ts
  deno test --lock=deno.lock --frozen --allow-env supabase/functions/tests/
  deno check --lock=deno.lock --frozen supabase/functions/send-event-reminders/index.ts \
             supabase/functions/send-serving-reminders/index.ts \
             supabase/functions/clean-up-expired-data/index.ts \
             supabase/functions/send-supper-reminders/index.ts \
             supabase/functions/refresh-church-records/index.ts \
             supabase/functions/send-announcement-pushes/index.ts \
             supabase/functions/send-message-pushes/index.ts
  ```

- **Every `index.ts` entry point is type-checked on every PR** (CWA-45 / #311). They import supabase-js as an exact `npm:` version (`npm:@supabase/supabase-js@2.110.9`), and `deno.lock` holds the hash of each registry tarball it brings in; import it that way, never from a URL that builds the package on request, because those bytes can change under a pinned version and fail every frozen step. The `deno-test` job in `.github/workflows/supabase.yml` runs `deno check --frozen` on all of them as a failing step (no `continue-on-error`). Every deno step in that job runs `--frozen`, so a stale `deno.lock` fails it instead of being rewritten in the runner. `deno.lock` covers only what the edge functions import: the job sets `DENO_NO_PACKAGE_JSON=1`, because otherwise Deno copies `package.json`'s dependency list into the lock and every npm bump would fail the job until the lock was refreshed by hand. With that set Deno has no automatic lockfile, so each command names it with `--lock=deno.lock`. Run the commands exactly as above: without the variable, Deno writes the `package.json` list back into the lock and the job fails on it. To refresh the lock after changing an edge-function import, run them once with `--frozen=false`; Deno keeps the entries of an import that is gone, so delete those by hand and run the commands again with `--frozen`. The `libphonenumber-js` version in `supabase/functions/_shared/phone.ts` follows the one `package-lock.json` resolves, and the job fails while they differ (`node scripts/ci/phone-library-version.mjs --check`). On a pull request Renovate opened, the release bot moves `phone.ts` and refreshes `deno.lock`; on your own, name the web app's version in `phone.ts` and do the refresh by hand. The job is a required check in `main`'s branch protection, so a red `Edge function unit tests` blocks the merge. Post-merge, `supabase functions deploy` compiles them again, after `supabase db push` and before the new app goes live, so a broken entry point that reached `main` stops the deploy with the schema already migrated and the old app still live. Run `deno check` on all of them yourself before pushing.
- Keep logic that can be unit tested in `_shared/`: the entry points execute `Deno.env.get(...)`, `resolveServiceKey()`, and `Deno.serve()` at module top level, so nothing in them is importable from a test.

### Testing

- pgTAP suites live in `supabase/tests/`. Run them locally through the shared stack's container — each file is wrapped in `begin;`/`rollback;` so it never persists anything:

  ```bash
  docker exec -i supabase_db_small-group-hub \
    psql -U postgres -d postgres -f - < supabase/tests/<file>.sql
  ```

  On a branch that adds a migration, run them against the branch's own database instead: replace `supabase_db_small-group-hub` with `supabase_db_<project_id>`, the container of that branch's stack.

- **Never run `supabase test db` locally.** It resets the database, which violates the shared-stack rules above. CI runs it in the `pgtap` job of `.github/workflows/supabase.yml` against an ephemeral, isolated Postgres.
- Regenerate DB types after schema changes with `npm run db:types` (read-only against the local stack; a branch on its own database runs the `--workdir` command in the migration rule above instead); CI fails if `lib/supabase/database.types.ts` drifts from the migrations. The Supabase CLI version is the `supabase` devDependency in `package.json` — `npm run db:types` and CI both use it, so never regenerate with a globally installed CLI, whose output format differs between versions.
- Run `npm run guard:tenancy` before pushing anything under `app/`, `components/` or `lib/` — it is a blocking CI job and takes under a second. It also fails on a request-client read of all columns of `profiles` or of `profiles.email`, embedded reads included: select `PROFILE_COLUMNS` from `lib/profileColumns.ts` and read an address through `get_own_email()`, `admin_member_emails()` or `profiles_directory` ([`scripts/README.md`](scripts/README.md)).
- Adding a service-role client anywhere? Document it in `docs/security/service-role-inventory.md` in the same PR — every service-role query bypasses RLS and must be justified. All three entry points count: `createServiceClient()` in the app layer, `createClient(SUPABASE_URL, resolveServiceKey())` in the edge functions, and a standalone operator script under `scripts/` reading the service key from `process.env`.
  - **Where in the inventory matters.** `npm run guard:tenancy` parses the `## App routes and pages` and `## Lib helpers` sections and cross-checks every row against an actual `createServiceClient()` call site *and* the site count in the heading — a row there naming anything else fails the build twice over. `## Edge Functions` and `## Operator scripts` are not parsed; document those there, or in prose, and do not "fix" a guard failure by editing the script's exclusion lists.
- A change that moves a tenancy or visibility boundary a signed-in member can see — RLS on people or content, the group frame, the directory scope — needs a Playwright spec in `e2e/` asserting the rendered consequence (names, options, counts; never layout), alongside its pgTAP proof. Existing boundaries are listed in `e2e/README.md`; the suite asserts boundaries only.
- The `e2e` job in `.github/workflows/test.yml` runs the suite with `npx supabase start` on an ephemeral stack, and that is the only sanctioned way to run it in CI. Locally, `npm run test:e2e` runs against the shared stack with no reset — the seed is already applied there, and the one spec that mutates state forces the setting back to the seed default (off) in its `beforeAll` and `afterAll`.
- `npm run lint` runs on every PR (the `Lint` job in `.github/workflows/test.yml`) with `--max-warnings=0`, so a warning fails the job. The job is a required check in `main`'s branch protection, so a red `Lint` blocks the merge — run it locally before pushing. It was broken repo-wide by a brace-expansion/minimatch conflict (#299) until #309 scoped the override by major; any older instruction to skip lint is stale.

## Git & PRs

- Conventional commits. Only `fix`, `feat`, `perf`, and breaking changes trigger a release. Use `ci:` / `ci(scope):` commits on `ci/` branches for CI/infra changes; `docs:` / `chore:` for other non-release changes.
- **Merge a PR only when the person you work for, who has the right to merge it, explicitly and directly tells you to merge that specific PR** (e.g. "merge #123", "merge it in now"). The one exception is a standing rule that person has written in their own local agent file, such as an uncommitted `AGENTS.local.md`; it covers only agents working for them, and only as far as its words go. Never infer or assume merge intent — green CI, "looks good", "ship it", an approved plan, or an implied next step do NOT authorize a merge. Default to opening the PR (draft is fine) and stopping. If it's at all ambiguous whether an instruction is an explicit merge directive, leave the PR open and ask.
- `main` does not require a PR to be up to date with it, so a green PR can merge without a rebase. Rebase first, and let CI run again, when the PR touches files that something merged since it last took in `main` also changed, or when it carries a migration and `main` has gained a migration since then. A PR's migration must also sort after the newest one on `main`: rename it and regenerate the types, as the migration rule under "Database — hard rules" says. Carrying a migration is not by itself a reason to rebase; a merge commit of `main` counts as taking it in. Prod changes only through a release PR, so staging and `main`'s own CI runs are the net for two PRs that pass alone but break together: after a batch of merges, check that `main`'s latest CI runs are green before a release PR is merged.
- **Review order.** One review is enough. Use the first one that is available:
  1. The CodeRabbit review on the PR.
  2. If CodeRabbit says "Review limit reached", the local CodeRabbit CLI: `coderabbit review --agent --base origin/main`.
  3. If the CLI has no reviews left, comment `@kody start-review` on the PR.

  Before a merge, every review thread on the PR is resolved.
- Sign off every commit (`git commit -s`): the DCO check fails a pull request with a commit that has no `Signed-off-by` line. How to fix commits already pushed: [`CONTRIBUTING.md`](CONTRIBUTING.md#license-and-sign-off).
- Do not include Claude/AI session links in PR titles or bodies.
- Do not compare two42 with other products in tickets, commits, PR titles or bodies, or code comments.
- **Docs ship with the change.** A change to anything a member, leader, church admin or operator sees, or to a setup step, updates the matching page under `docs-site/content/docs/` in the same PR, using the app's own copy; a change nobody can see gets the `docs-not-needed` label instead. The `Docs freshness` check names each page whose `sources` the change touched; [`docs-site/README.md`](docs-site/README.md) explains it.
- How work moves from idea to release, and what Todo means: [`docs/contributing/workflow.md`](docs/contributing/workflow.md).
- For the maintainer's own tickets, build one only when it is in Todo. Someone contributing from outside doesn't wait for that: they can open an issue and its pull request at any time, with `Closes #NNN` in the body ([`CONTRIBUTING.md`](CONTRIBUTING.md)). The early parts of an effort that spans several PRs land behind that effort's reveal switch, so `main` stays releasable.
- Tickets live in Linear (team key `T42`). Ticket titles, labels, project names, and which PR template to use are specified in [`docs/contributing/issues-and-prs.md`](docs/contributing/issues-and-prs.md). Ticket titles are plain English; the PR title is the conventional-commit form, `<type>(<scope>): <ticket title>`, with the type taken from the ticket's Type label. The body follows the template for the ticket's Type label — GitHub does not apply templates to PRs opened through the API, so copy its structure yourself.

## Local dev

- Multiple dev servers run in parallel worktrees. Pick a free port (`npm run dev -- -p <port>`) instead of assuming `:3000`.
- Run `npm install` with network access: sandboxed installs often time out or fail DNS resolution in this repo.

## UI conventions

- The brand and design system — wordmark, typography, and the canonical color palette (Clay / Marigold / Espresso / Warm Paper) — is specified in [`docs/design/DESIGN.md`](docs/design/DESIGN.md). Treat it as the source of truth; keep it and any theme tokens in sync.
- Plain, functional copy: verb+noun labels, no salesy subtitles or cute metaphors.
- Product vocabulary is defined in [`CONTEXT.md`](CONTEXT.md) — household (not family), church admin, leader, event, lesson, and the Add / Delete / Remove verbs. Copy, tickets, and docs use those terms and avoid the alternatives it lists; routes and database names may differ.
- Anyone in a connection group should be able to use every member-facing screen without help — large type, high contrast, generous touch targets — without the UI feeling dated. Never describe the audience by age, in copy or in docs.
- Assignment/roster UIs show current members by default with an explicit "add" mode — never render full toggle lists of every person.
- Base UI `Select` components must receive the `items` prop, or the trigger renders raw values.
- Per-org branding (`organizations.branding`) is admin-supplied free text reaching CSS and RFC 5322 headers. `HEX` in `lib/contrast.ts`, the `CONTROL` control-character strip in `lib/branding.ts`, `PLAIN_NAME` in `lib/email/identity.ts`, and `SENDING_DOMAIN` in `lib/email/identity.ts` (the `org_email_domains.domain` gate on the `From:` address, verified-status-gated) are the injection boundary — not style choices. Do not relax them to support richer names or color formats; add a new validated key instead. `supabase/functions/_shared/branding.ts` mirrors all four byte-for-byte; a change lands on both sides. Emailed links are built on the one canonical host (`siteConfig.url`, or the `SITE_URL` secret in the edge functions), never on a per-org value — see [`docs/security/domains.md`](docs/security/domains.md).

## Logging

- Every log line in `app/`, `lib/`, `components/` and `supabase/functions/` goes through `lib/log` (`supabase/functions/_shared/log.ts` is its byte-for-byte copy); lint refuses a direct `console` call. The helper never writes an error's message, details or hint, but **no lint checks what a call site passes it**: `route` is a fixed pattern and never a path read from the request, an invite token never goes in `ids`, and nothing a person entered goes in `route`, `step` or `stepOf()`. What is logged and what never is: [`docs/security/logging.md`](docs/security/logging.md).

## Code comments

- Code comments and test titles must not carry planning/tracking tags — `Phase N`, `PR N`, `CWA-NN`, `T42-NN`, `#NNN`, `decision Dn`, `§n` — keep the explanation, drop the tag. Tracking context belongs in commit messages and PR bodies, not in code that outlives the ticket.
- A comment earns its place only by telling a future reader something the code cannot: a non-obvious constraint, a why, or the condition under which a workaround can be removed. Do not narrate what the code does, how a decision was reached, or the history of a change — that belongs in the commit message and PR body. One or two lines, matching the density of the surrounding file.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
