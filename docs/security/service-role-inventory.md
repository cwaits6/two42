# Service-Role Client Inventory

Every place the app bypasses RLS via `createServiceClient()` (defined in
`lib/supabase/server.ts`) or the service key directly (Edge Functions).
`org_id` **is** the enforced tenant boundary (CWA-10 Phase 3, #212 — see
[`tenancy-model.md`](tenancy-model.md)), and a service-role client is NOT
constrained by the per-org RLS policies that enforce it. Every site below is
therefore a potential cross-tenant leak vector, and each row carries the
explicit mitigation that stands in for RLS on that surface. (This inventory
began as CWA-7 Phase 0, #209, when the boundary was still a future change.)

**Adding a new `createServiceClient()` call site? Add a row here in the same
PR, with the justification and the tenancy risk.**

## Automated enforcement

The blocking `Service-role org_id guard` CI job runs
[`scripts/check-service-role-org-scope.mjs`](../../scripts/README.md), which
turns this document's rules into assertions:

- Every service-role query chain in `app/` and `lib/` — `.from()` and
  `.rpc()` alike — must carry an `org_id` predicate (Tier B), unless it is a
  documented org anchor — marked in code with a reasoned
  `// org-anchor: <why>` comment. Every anchor chain in the tables below
  carries that marker in-file; the script has no allowlist.
- The email fan-out chains (feedback admins, serving broadcast, leader cancel
  notices, the event reminder job's read of `events` in
  `supabase/functions/_shared/event-reminders.ts`, and the readers of a notice
  about a changed event, `event_notice_outbox()`) are Tier A: they must be scoped and may **not** use the marker —
  an `// org-anchor:` on a fan-out is itself a failure. These surfaces push
  one org's data to third parties and email cannot be recalled.
- Exported `lib/` helpers taking a `SupabaseClient` parameter must scope the
  chains rooted at it (Tier C — a helper that *can* receive a service client
  must scope unconditionally). No module is exempt.
- Every chain under `supabase/functions/` (entry points and `_shared/`) must
  carry an explicit `org_id` predicate, an explicit `org_id` on insert, or an
  `org_id`/`_org_id` RPC argument, or a reasoned marker; only the
  `organizations` tenant root is exempt.
- **This file itself is kept in sync**: every `app/`/`lib/` file calling
  `createServiceClient()` must have a row in the tables below, every row must
  name a real call site, and the site counts in the two section headings must
  match reality. The bold rule above is now machine-enforced.

The guard is static and syntax-only; it proves a predicate is *present*, not
that its value is correctly derived. The "Org derived from" column below —
the validated-anchor provenance — remains a review responsibility. What it
does and does not see, stated precisely:

- **`.rpc()` calls are inspected** the same way as `.from()` chains: an
  `org_id`/`_org_id` argument property is the predicate, and a call without
  one needs a reasoned marker (`provision_organization()` in
  `app/api/platform/organizations/route.ts` and `serving_signup_apply()` in
  `app/api/serving/link-action/route.ts` carry one). Whether the argument's
  value is the right org is still review.
- **`supabase/functions/` is scanned**, with every chain collected regardless
  of its root. Neither the value bound by `forEachOrg()` nor the
  correctness of the tenant iteration itself is proved — only that each
  chain names `org_id`.
- **Nested embeds are explicitly asserted on the parent** — a chain whose
  `.select()` embeds a relation and carries no org predicate or marker fails
  with a message naming the embed. This is a heuristic on the select string,
  not a PostgREST parser, and it sharpens the message rather than adding a
  second gate: a scoped parent passes as before.
- **The pinned cross-org assertions are substring counts, not reachability
  analysis.** All three hand-written checks are pinned (the two signed-link
  surfaces and `app/api/household/link-member/route.ts`); the pin proves the comparison
  and its denial log exist, not that the code path is reached.

## Org scoping status

`org_id` is now the database-enforced boundary for anon/authenticated roles
(see [`tenancy-model.md`](tenancy-model.md)) — but service-role clients
carry `BYPASSRLS`, so every site below needed its own per-site mitigation.
With this pass both tables are closed; storage writes/deletes were closed
by CWA-57 / #328 (org-partitioned `storage.objects` policies — see
tenancy-model.md "Storage tenancy"), and storage reads by CWA-59 / #333
(private buckets + signed URLs, the revisit ADR-3 tracked).

Two service-key users live outside the "App routes and pages" and
"Lib helpers" tables by design — the one-time storage re-key and the prayer
request conversion operator scripts; see the "Operator scripts" section below.

Every app-code site below now derives `org_id` from an anchor it has already
validated — the calendar subscription-token row, the HMAC-signed link's
group row, the family-invite row, the caller's own RLS-scoped profile, or
`app_request_org_id()` resolved through the cookie-bound request client —
and filters every subsequent service-role query on that value. The interim
default-org UUID constant is deleted from `lib/org.ts`.

`app_request_org_id()` resolves the calling principal's org and nothing
else: it is NULL for an anonymous request, whatever headers it carries. No
anonymous surface resolves an org through it any more; the slug join page
that did is retired. Its two app-layer callers — `lib/storage/upload.ts` and
`lib/email/identity.ts`, through the single fail-closed
`resolveRequestOrgId()` in `lib/org.ts` — run with a session, and both fail
closed on an RPC error and on a NULL result (logged each time) rather than
fall back to an org.

**Anonymous entry points are token rows**, each read on the service client
under an `// org-anchor:` marker and each the org anchor for everything that
follows: `/setup-account` (the `access_requests.signup_token` row, via
`verify-token` / `setup-account`), `/join/family/[token]` (the
`family_invites` row, and its request and join routes below), `/serving/go` (the
HMAC-validated `teams` row) and `/join/[token]` (the `group_invites` row).
Every one of them fails closed on both failure modes — a lookup error and no
row each take the page's generic invalid path, never a fallback org.

The link that stops serving emails for a member without an account is the one
anonymous entry point with no anchor row to read first: its HMAC-validated
token names the profile and its org together, and both the landing's read and
the route's write filter `profiles` on `id` **and** `org_id`. A token whose
pair does not exist matches no row, which is the same invalid link as a bad
signature. It lands on `/serving/go` too; the two kinds of token differ in
their signed `a` field, and neither verifier accepts the other's.

Those initial lookups are deliberately unscoped: the `signup_token` read in
`app/api/auth/setup-account/route.ts` and `app/api/auth/verify-token/route.ts`,
the `family_invites` read in `lib/households/inviteLookup.ts` (for the
`/join/family/[token]` page and `/api/family-invites/preview`),
`app/api/family-invites/request/route.ts` and
`app/api/family-invites/join/route.ts`, and the `group_invites` read in
`lib/groups/inviteLookup.ts` (for the `/join/[token]` page and `GET
/api/join/[token]`), where the token row is what resolves the org.
The same two setup routes make one more unscoped read, of
`member_account_requests` by the hash of the token, for a setup link sent to a
member without an account (`app/api/auth/member-invite.ts`).
Each fails closed if it yields no row, and every subsequent operation is
scoped to the resolved row's `org_id`.

Two deliberate behaviour changes shipped with this pass:

- `feed.ics` gained the owner role re-check `events/[id]/ics` already had —
  a token whose owning profile is `pending` or deleted now returns `401`
  instead of a full event list.
- `family-invites/claim` (since removed; a household is claimed in
  `auth/setup-account` for a new account and in `family-invites/join` for an
  existing one): the scoped `profiles` update returning zero rows
  became a real `500` instead of a silent success.

The two Edge Function sites were closed by the parallel edge-function
stream (Phase 3, #212 — see the table below).

What earlier phases already closed on this surface:

- `getServingLinkMode()` (`lib/serving/config.ts`) requires an `orgId` and a
  `groupId` and filters `group_settings` on both (Phase 2 closed the
  key-only read that errored outright at two orgs; the setting is per group
  now). All four call sites derive both ids from the validated team row. The
  edge-function copy, `resolveGroupLinkMode()` in
  `supabase/functions/_shared/groups.ts`, takes the same two ids and throws
  on query error instead of silently degrading links to unsigned.
- `app/api/serving/link-action/route.ts` derives `org_id` for its inserts
  from the HMAC-validated group row instead of the hardcoded default-org
  constant; the composite `(group_id, org_id)` FK enforces the pairing.
- The DB-layer analogue, `giving_stewards_can_manage()`, is org-scoped in
  the schema itself.

## Platform operator surface status

The `/platform` operator surface introduces a new anchor class:
**platform-admin authority**. Every `/platform` site below gates on
`getPlatformAdmin()` / `requirePlatformAdmin()` (`lib/platform/access.ts`),
resolved through the cookie-bound request client — `is_platform_admin()` is
SECURITY DEFINER over `platform_admins` keyed on `auth.uid()`, and an RPC
error denies. A platform admin's authority is **cross-org by design**, so
these sites read `organizations` (the tenant root, no `org_id`) unfiltered
or by `.eq("id", id)`; that is the point of the surface, not a leak. The one
org-owned table touched (`access_requests`) is always filtered
`.eq("org_id", id)` — on a BYPASSRLS client that filter IS the tenant
boundary. The restrictive RLS floor gains no platform-admin escape hatch;
the cross-org reach lives only in these app-layer sites.

## Serving signup RPC — a definer-function bypass surface

The serving signup insert pair (`serving_signups` + `serving_signup_attendees`)
is written by a `SECURITY DEFINER` function pair
(`20260803010000_serving_signup_rpc.sql`), not by direct PostgREST inserts —
the compensating-delete pattern it replaced could orphan a signup row and
wedge that Sunday behind `unique (group_id, service_date)`:

- `serving_signup_apply(_group_id, _service_date, _actor_id, _attendee_ids)`
  — the atomic core. EXECUTE: `service_role` only (the signed-link route
  passes its HMAC-validated profile id as the actor). Every attendee other
  than the actor must hold a `team_members` row for the team in the team's
  org (`SV004`): the household rule decides who may add whom, being on the
  team decides who can be on a date
  (`20261116000000_serving_blocks_couples_reminder_time.sql`). The date must
  be one of the team's dates (`SV006`): a Sunday, not before the church's
  local date, inside the set block or the rolling window, read from the
  team's own `serving_team_settings` row and the org's time zone.
- `serving_signup_create(_group_id, _service_date, _attendee_ids)` — the
  authenticated entry point; actor from `auth.uid()`, group org pinned
  against `app_request_org_id()`, the caller's standing on the team
  checked in the body. EXECUTE: `authenticated` + `service_role`. No `anon`
  grant on either — the signed-link routes run server-side on the
  service-role client.

`serving_signups` has no INSERT policy, so these two functions are the only
way a client takes a date and their rules cannot be skipped with a direct
insert.

`SECURITY DEFINER` bypasses RLS, so **the org resolution and equality checks
in the function bodies are the tenant boundary; no lint sees them.**
`schema_tenancy_lint.sql` check 4 only proves the source mentions `org_id`;
the resolution order (org from the `teams` row, never a caller
parameter; every other row asserted to carry it) is review-enforced. The
grant matrix and the org checks are pinned by
`supabase/tests/serving_signup_rpc_suite.sql`.

## Changing who is serving — a definer-function bypass surface

`serving_signup_change(_signup_id, _attendee_ids)`
(`20261116000000_serving_blocks_couples_reminder_time.sql`) replaces the people
on one date: a couple, one of them, or the other. EXECUTE: `authenticated` and
`service_role`, no `anon` grant; reached from `PATCH /api/serving/signups` on
the cookie-bound client.

`SECURITY DEFINER` bypasses RLS, so **the checks in the body are the whole
permission.** The actor comes from `auth.uid()` only; the org from the signup
row, pinned against `app_request_org_id()` and fail-closed on NULL; the actor
must have tapped Sign up or be listed on the date (`SV005` otherwise); and
every new attendee must be the actor, or the actor's spouse when the actor is
the primary or spouse of a household, in the same org (`SV002` otherwise),
and on the signup's team (`SV004` otherwise, from an org-filtered
`team_members` read). A group leader or team lead who is not on the date is
refused: they cancel it instead. The grants, each refusal and the attendee row counts are pinned by
`supabase/tests/serving_signup_change_suite.sql`.

## Filling a date for a team member — definer-function bypass surfaces

`serving_signup_assign(_team_id, _service_date, _attendee_ids)` and
`serving_signup_reassign(_signup_id, _attendee_ids)`
(`20261221000000_members_without_account.sql`) let a leader or a team's lead
put that team's members on an open date, and change who is on a date a leader
filled. EXECUTE: `authenticated` and `service_role`, no `anon` grant; reached
from `POST` and `PATCH /api/serving/assignments` on the cookie-bound client.

`SECURITY DEFINER` bypasses RLS, and neither `serving_signups` nor
`serving_signup_attendees` has an INSERT policy, so **the checks in the bodies
are the whole permission.** In both:

- the actor comes from `auth.uid()` only;
- the org comes from a server-owned row (the `teams` row for assign, the
  `serving_signups` row for reassign), pinned against `app_request_org_id()`
  and fail-closed on NULL (`SV002`). No parameter names an org;
- the actor must pass `can_change_team_members(team, false)`: the group's
  leader, a member with Manage teams, a church admin, or the team's lead; on
  the prayer team, the group's leader and its lead only (`SV004`). This is the
  rule the `team_members` policies use, so whoever can edit a team's roster
  can fill its dates and nobody else can;
- every attendee must be a non-pending profile in that org (`SV002`) holding
  a `team_members` row for that team, read with the org filter (`SV004`). A
  group member who is not on the team cannot be put on its dates. The
  comparison counts over the DISTINCT list, so a NULL element fails it.

`serving_signup_assign` also holds the date rule `serving_signup_apply()`
holds (`SV003` sign-ups off, `SV006` not one of the team's dates) and never
takes over a held date: `unique (team_id, service_date)` with `DO NOTHING`,
then `SV001`. `serving_signup_reassign` refuses a date whose `assigned_by` is
NULL (`SV005`): a date a person took themselves stays theirs to change,
through `serving_signup_change()`. It also refuses a team whose sign-ups are
off (`SV003`) and a date before the church's local today (`SV006`), so who
served on a past Sunday is never rewritten, nor mailed about.

`created_by` is the first person on the date, never the leader, and the leader
goes in `assigned_by` (composite FK, `on delete set null (assigned_by)`). So
the person's own Cancel, the couple's Change and the signed cancel link decide
exactly as they do for a self sign-up, and deleting a leader's account does
not delete the dates they filled. Removing a date is the unchanged DELETE
policy on `serving_signups`.

The grants, each refusal and the rows left untouched are pinned by
`supabase/tests/serving_signup_assign_suite.sql`, for a plain member, a team
member who is not the lead, the leader of another group, the lead of another
team and another org, on assign, change and remove.

## Members without an account — definer-function bypass surfaces

A member without an account is an `auth.users` row that no sign-in route can
produce a session for, plus a `profiles` row with `has_login = false`
(`20261221000000_members_without_account.sql`). Three pieces bypass RLS.

**`handle_new_user()`'s new branch.** The trigger function is `SECURITY
DEFINER` and writes `profiles` and `group_members`. The branch is taken only
for an auth user whose `id` is a row of `member_without_account_adds`, and the
org, the group and the name all come from that row:

- the row is written by the signed-in leader on the cookie-bound client. Its
  INSERT policy is the tenant and permission check: `org_id =
  app_request_org_id()`, `created_by = auth.uid()`, and a church admin, the
  group's leader or a member with Manage members, the same people the
  `group_members` INSERT policy lets add a plain member. `org_id` defaults to
  `app_current_org_id()` and the FKs into `groups` and `profiles` are
  composite, so the row cannot name another org's group;
- only the service-role admin API can choose a new auth user's `id`, so a
  sign-up request can never match a row. The admin API writes `app_metadata`
  in a second statement after the insert, so the trigger cannot be told
  anything through it, which is why this branch keys on the id;
- the auth user's address must match `no-login-<uuid>@no-login.invalid`
  (`TN001` otherwise). `.invalid` is a reserved top-level domain that can
  never receive mail, and the random part is not the person's id;
- the trigger deletes the row as it uses it, so the table is normally empty.

**The `auth.admin.createUser` call** in
`app/api/groups/[groupId]/members/without-account/route.ts` (in the table
below) creates the user with no password, `email_confirm: true` and a ban.
Confirmed is load-bearing: GoTrue treats an unconfirmed address as free to
sign up again, and where email confirmation is off that returns a session.
Confirmed and banned, sign-up answers `user_already_exists`, a password
sign-in answers `user_banned`, and a sign-in link or a password reset is
mailed to the `.invalid` address and refused with `user_banned` if redeemed.

**`group_member_without_account_update(_group_id, _profile_id, _first_name,
_last_name, _email, _phone)`** sets the person's name, email and mobile phone.
EXECUTE: `authenticated` only. The profiles UPDATE policy admits the person,
their household and a church admin; a group's leader is none of those, so the
function's checks replace it: the actor from `auth.uid()`; the org from the
`groups` row, pinned against `app_request_org_id()` and fail-closed on NULL;
the caller must pass `is_admin()` or `has_group_permission(_group_id, 'members')`,
the same people the insert policy lets add one; and the
target must be a `has_login = false` profile with a `group_members` row in
that group, in that org. An unknown group, another org's group and a caller
without the permission all raise `NA001`. A target with an account, or one
outside the group, raises `NA002`, so the function can never edit a person who
can sign in. When the person is hidden from the
directory, the email and phone sent are ignored and the stored ones kept, because
a leader is not shown them. An address already on another profile, on a pending or
approved access request, or on a household invite not yet accepted, in the org
raises `NA003`. That check is the `profiles_member_without_account_email`
trigger (SECURITY DEFINER, `search_path = ''`, EXECUTE revoked from `public`,
`anon` and `authenticated`), on any update of the email of a `has_login =
false` profile, so the church admin's Edit member form, which updates
`profiles` directly, is held to it too. It reads only rows in `new.org_id`, and
an advisory lock per org makes two edits take turns. The same lock is taken by
the `access_requests_member_without_account_email_lock` trigger (before an
insert, or an update of `email` or `status`) and the
`family_invites_member_without_account_email_lock` trigger (before an insert,
or an update of `invite_email`), through
`member_without_account_email_lock()`: not SECURITY DEFINER, since it only
takes the lock, `search_path = ''`, EXECUTE revoked from `public`, `anon` and
`authenticated`. An edit that runs while a request or invite is being written
waits for it to commit, so it sees that address instead of missing it.

**`group_member_without_account_rename(_group_id, _profile_id, _first_name,
_last_name)`** sets the name alone, with the same EXECUTE grant, the same checks
and the same `NA001`, `NA002` and `NA004`. Edit member saves through it for a
person it showed as hidden: the form never showed the email and phone, so it must
not be able to change them, even when a church admin has turned the setting off
since it opened.

`profiles.has_login` is kept by the `profiles_keep_has_login` trigger: no
`anon` or `authenticated` update changes it, a church admin's included.

Contact email lives only in `profiles.email`. No sender reads
`auth.users.email`, and every sender skips a NULL `profiles.email`, so nothing
is mailed to a member without an account until a leader enters an address.

Pinned by `supabase/tests/members_without_account_suite.sql`: who may start an
add, which auth users the trigger admits, who may edit, and what a plain
member, the leader of another group and another org can add, see and edit.

## Turning a member without an account into an account — definer-function bypass surfaces

`member_account_requests` (`20261222000000_member_account_requests.sql`) holds
an invite to two42 sent to a member without an account, or a request that an
existing account take that member over. It has the restrictive isolation
policy, no permissive policy and no grant to `anon` or `authenticated`, so a
client reaches it only through the functions below. Only the sha-256 of a
link's token is stored. Nothing in this flow matches people by name or
address: each request starts from a leader's choice on one member.

All of these but `member_account_invite_arm()`, `_claim()`, `_fence()`,
`_release()` and `member_without_account_caller_holds_all_groups()` are
`SECURITY DEFINER`; all set `search_path = ''`, and EXECUTE is revoked from
`public` and `anon`.

**A member in more than one group.** An invite or a link carries every group
the member is in, so a leader of only one of them would otherwise decide for
the others: invite an address they control, or link their own account, confirm
it themselves and become a member of the other groups. Both functions therefore
also require `member_without_account_caller_holds_all_groups(org, member)`:
`is_admin()`, or `is_group_leader(g)` or `has_group_permission(g, 'members')`
for every `group_members` row of the member in that org. It is `SECURITY
INVOKER`, EXECUTE revoked from every client role, and called only from the
definer functions after they have pinned the org. A caller who fails it gets
the same `MA001` / `ML002` as one with no permission at all, which says nothing
about the member's other groups.
**`member_without_account_convertible(_group_id)`** — EXECUTE:
`authenticated`, `SECURITY DEFINER`, read-only. Returns the ids of the
`has_login = false` members of the group whom the caller passes that check,
only when the `groups` row's org is `app_request_org_id()` and the caller
manages the group; nothing otherwise. The group's member list uses it to offer
Invite to two42 and Link to account only where they will work.

**`member_without_account_invite(_group_id, _profile_id, _email)`**
— EXECUTE: `authenticated`. Saves the member's email and opens the invite its
setup link is checked against. It takes no token: whoever may invite could
otherwise pick one and finish the setup at an address they do not own. A new
request is stored under a hash nothing hashes to (`fresh = true`), and only
`member_account_invite_arm()` gives it a working one. An open request at the
same address is kept (`fresh = false`), so the link already sent works until a
resend is delivered; one at another address is replaced. Actor from
`auth.uid()`; the org from the `groups` row, pinned against
`app_request_org_id()` and fail-closed on NULL; the caller must pass
`is_admin()`, `is_group_leader()` or `has_group_permission(_group_id,
'members')`, and the every-group check above; the target must be a `has_login = false` member of that group in
that org. The expiry (14 days) is set in the functions, not passed in. Refusals:
`MA001` unknown group, another org's group, no permission or a group of the
member's the caller does not manage, one answer for all four; `MA002` not such
a member; `MA003` the address is a `has_login` profile in this org (Link to
account is the way); `MA008` the address belongs to another auth user or a
`has_login` profile elsewhere, or is approved or invited in another org (the
invite cannot be aimed at an address that already has an account). `MA008`
says only that the address cannot be invited from here, the same thing
`/api/join/[token]` already answers anyone holding a group invite link;
`MA007` a setup holds the member's invite right now;
`MA004` invalid values; `MA005` an `access_requests` row for the address in
this org is `denied`, the same rule `group_invite_redeem()` holds as `GI004`;
`MA006` the address is on another profile, a pending or approved request or an
open household invite in this org. The existence checks return nothing.

**`member_without_account_link_request(_group_id, _profile_id, _account_id,
_token_hash)`** — EXECUTE: `authenticated`. Opens the request an account holder
must confirm; it moves nothing. Same org anchor. The caller must pass
`is_admin()` or `is_group_leader(_group_id)`: Manage members is not enough. The
account must be a non-pending `has_login` profile `where org_id = ` the group's
org, which is the cross-church refusal (`ML004`). `ML002` not allowed,
including a group of the member's the caller does not manage, `ML003` not a
member without an account in that group. Expires in 7 days. The row is written
unarmed (`armed_at` null): no one can answer it, and the member's earlier
request stays live, until the route arms it.

**`member_account_link_arm(_request_id)`** — EXECUTE: `authenticated`. Called
by the link route once the email has left. Locks the member's profile, then
the request `where org_id = app_request_org_id() and created_by = auth.uid()`,
unused and unarmed, re-checks that the caller is still a church admin or a
leader of the request's group who passes the every-group check (`ML006`
otherwise), deletes the member's earlier armed `link` row in that org, and
stamps `armed_at`. A partial unique index allows one armed open link per
member.

**`member_account_invite_arm(_request_id, _org_id, _token_hash)`** — EXECUTE:
`service_role` only, `SECURITY INVOKER`. Called by the invite route once the
email has left, with the hash of the token it minted. Updates only an unused
`invite` row `where id = _request_id and org_id = _org_id`, setting the hash
and 14 days from now, stamping `armed_at` and clearing any lapsed setup hold;
`MC002` for an invalid hash, when no such row matches, or while a setup holds
the invite.

**`member_account_request_withdraw(_request_id)`** — EXECUTE: `authenticated`.
Deletes an open request only `where org_id = app_request_org_id() and
created_by = auth.uid()` and `armed_at is null`. The routes call it when the
email never left; a request another send to the same address armed in the
meantime is kept, because its link is in the person's inbox.

**`member_account_link_resolve(_token_hash)`** — EXECUTE: nobody but the
functions below. Locks the request by its hash and raises `ML001` unless it is
an armed, unused, unexpired `link` row whose `account_id` is `auth.uid()` and whose
`org_id` is `app_request_org_id()`. One answer for unknown, used, expired and
someone else's, so it says nothing about other people's links.

**`member_without_account_link_preview(_token_hash)`**,
**`member_without_account_link_confirm(_token_hash, _household_id)`** and
**`member_without_account_link_decline(_token_hash)`** — EXECUTE:
`authenticated`. Each starts with `member_account_link_resolve()`, so only the
account holder, signed in, in the request's org, gets past the first line: not
the leader who asked and not a church admin. The request row is the tenant
anchor and every statement after it is filtered by that row's `org_id`.
Preview returns three names and, only when the account has no household and the
member has one, that household's id and name. Decline deletes the request. Confirm locks the
member's profile before the request, the order the request function takes
them in, then re-checks, under row locks, that the member is still `has_login = false` and the account
still a `has_login` profile in that org, then copies the member's
`group_members` (with labels), `team_members`, `serving_signup_attendees`,
`supper_party_members`, `supper_replies`, `rsvps`, `event_hosts` and `class_teachers` rows onto the
account with `on conflict do nothing`, so a group, team, date, event reply or co-host place both hold keeps
one row, the account's (`event_hosts` since
`20261231170000_link_keeps_co_hosts.sql`). It skips `event_hosts` on an event
the account made: the insert policy that keeps the maker out of that table
doesn't apply to this function, so it keeps the rule itself. It also repoints
`serving_signups.created_by`, which would otherwise cascade, and deletes the member's `auth.users` row, which takes the
profile, what is left on it and the request. `group_member_permissions`,
reminder send logs and church records links are not moved. The household and
relationship move only when the account has none and `_household_id` is the
member's own household at that moment; the id comes from the page and is only
compared, so it can never choose a household, and a mismatch or null moves
none while the rest completes. A `family_members` row tied to the member is
retied to the account either way, before the delete would clear it. It
returns the member's photo keys, which the route removes through
`removeAvatarObjects()` under the caller's own org. Since
`20270101080000_member_since.sql` the account also takes the member's Member
since in each group it was not already in
([Member since and Joined two42](#member-since-and-joined-two42--definer-function-bypass-surfaces)).

**`place_member_as_listing(_member_id, _listing_id, _household_id,
_relationship)`** — EXECUTE:
`authenticated`; `SECURITY INVOKER`, so the caller's own policies apply to every
statement. Refuses unless the caller is a church admin (`42501`), then locks a
`has_login = false` profile and an untied `family_members` row, both
`where org_id = app_request_org_id()`, takes the household from the listing,
which must still be `_household_id`, the one the church admin was asked about,
and writes the member's household and relationship and the listing's tie
together. If either row is missing or the listing is someone's, it raises
`HP004` and neither changes, as it does when the listing has moved.

**Setting up from an invite: `member_account_invite_claim(_request_id,
_org_id, _token_hash)`, `member_account_invite_complete(_request_id, _org_id,
_claim)`, `member_account_invite_fence(_request_id, _org_id, _claim)` and
`member_account_invite_release(_request_id, _org_id, _claim)`** — EXECUTE:
`service_role` only; all but complete are `SECURITY INVOKER`. Called by
`app/api/auth/setup-account/route.ts` through `app/api/auth/member-invite.ts`;
`_org_id` is always the one the route read from the request row. Each binds a
step to the row the earlier one validated, and the rows each statement changes
decide the outcome:

- *claim* locks the member's profile, then the `invite` row `where id and
  org_id and token_hash = _token_hash`, and refuses unless it is unused,
  unexpired, not held by another setup in the last five minutes, and its member
  is still a `has_login = false` profile at the invited address (`MC001`;
  `MC003` held; `MC004` used). It stamps a fresh `claim_id` and `claimed_at`
  and returns them with the row's address and group. While held,
  `member_account_invite_arm()` refuses to re-arm the row,
  `member_without_account_invite()` refuses with `MA007`, and the
  `profiles_member_invite_claim_guard` trigger refuses any change to the
  member's address with `MA007`, so the route's Auth write cannot put back a
  replaced address (which `handle_auth_user_email_change()` would copy onto the
  profile) or finish a replaced token.
- *complete* refuses unless the row's `claim_id` is `_claim` (`MC001`), then
  updates the profile only `where org_id = ` the row's org, `has_login = false`
  and the address is still the invited one; sets `has_login`, turns event and
  Supper club email on, and stamps `used_at`. Repeating it under the same claim
  on a used row does nothing, so the route repeats one call that answered with
  an error other than `MC001`.
- *fence* is what a failing setup calls before it takes the sign-in back: under
  the row lock, `NULL` if the row is used (the setup finished, nothing is
  banned); otherwise it swaps `claim_id` for a new one, so a completion of this
  setup still in flight cannot land after the ban and no other setup can start
  before it. `MC001` when the claim no longer holds the row; the route then
  bans nothing.
- *release* clears the hold `where claim_id = _claim and used_at is null`.

The confirm route, `app/api/account/link-member/route.ts`, creates no service
client: it calls confirm and decline on the cookie-bound request client, and
is limited per token hash and network address by `lib/attemptLimit.ts`, as
`app/api/join/[token]/route.ts` is. `app/link-account/[token]/page.tsx` reads
the request through the preview function on that same client. The invite
route, `app/api/groups/[groupId]/members/[profileId]/invite/route.ts`, opens
the request on the request client and uses the service client for one call,
`member_account_invite_arm()` (in the table below).

Pinned by `supabase/tests/member_account_requests_suite.sql`: every refusal
above by its SQLSTATE and by the rows it left untouched, that asking moves
nothing, what a confirmation moves, and that another org's admin and another
org's account get nowhere.

## Serving reminder claim — service-key only, SECURITY INVOKER

`serving_reminder_claim(_org_id, _send_date, _service_date, _team_ids)` (same
migration) is what the hourly `send-serving-reminders` job calls, once per
church per firing, before it tells anyone. It starts the day's pass for each
team that has none, fixing that pass's recipients from the service date's
attendees who are not pending and have an address or an account, then claims
every unsent reminder in those passes atomically. It returns each claimed
person with what may reach them now, read inside `_org_id`: `email_on` (an
address and `profiles.email_announcements` on), `push_on` (an account and
`notification_choices.push_serving` not off) and `was_pushed` (an earlier
firing set `pushed_at`, so no second push goes). It was dropped and made
again in `20270101070000_serving_supper_pushes.sql` because the return table
grew, with the same grant. EXECUTE: `service_role` only. It is `SECURITY INVOKER`: its only caller holds
`BYPASSRLS`, so a definer grant would add nothing, and the org checks in the
body are what keep a call inside one church. Each team's own `teams.org_id` is
compared with `_org_id`; a mismatch raises `SR001` before any write. The
tables it writes, `serving_reminder_passes` and `serving_reminder_sends`, carry
the restrictive isolation floor and no permissive policy or client grant at
all: only the service key reads or writes the sent record. Both are pinned by
`supabase/tests/serving_reminder_record_suite.sql`.

`serving_reminder_passes_prune(_org_id, _before, _limit)` (same migration) is
what the nightly `clean-up-expired-data` job calls, in a loop per church,
to delete that church's passes with a `send_date` before the retention
cutoff: at most `_limit` per call, oldest first, the sends going with each
pass through the foreign key. It exists because PostgREST cannot limit a
delete. EXECUTE: `service_role` only, `SECURITY INVOKER` for the same
reason as the claim; every row it reads and deletes is filtered on
`_org_id`, which the job takes from `listActiveOrgs()`. The same suite pins
the grant, the bound and that another church's passes stay.

## Household event answers — definer-function bypass surfaces

`supabase/migrations/20261231090000_household_event_answers.sql`. A member
answers a date of an event for the people of their household who are in the
event's group. The `rsvps` write policies stay own-row only, so these two
functions are the whole boundary. The org anchor of both is the caller's own
`profiles` row, read through `auth.uid()`: no parameter names an org or a
household.

**`my_household_profile_ids(_group_id)`** — EXECUTE: `authenticated`. Read only.
Returns the ids of the caller and of the profiles with the caller's
`family_id`, in `app_current_org_id()`, that are non-pending members of the
group. It returns none unless `is_group_member(_group_id)`, so it says nothing
about a group the caller is not in, and a caller with no household gets only
themselves. It returns ids, never names: those are read under the caller's own
RLS. This is the one definition of who a member can answer for.

**`rsvp_set_for(_event_id, _occurrence_date, _profile_ids, _status,
_others_adults, _others_kids, _childcare_kids)`** —
EXECUTE: `authenticated`. Writes or clears one `rsvps` row for each named
person, all or none, and returns nothing. In order it refuses a caller with no
profile (`42501`), no date or no people (`22023`), an event that is not in the
caller's org and in a group they are an active member of, which is the `events`
read policy (`42501`), a date edited on its own (`22023`), and a list that is
not wholly inside `my_household_profile_ids()` of the event's own group
(`42501`). That last check is what keeps out another church's people, pending
people and people outside the group or the household. Every statement carries
the resolved org.

Pinned by `supabase/tests/event_household_answers_suite.sql`: every refusal by
its SQLSTATE and by the replies it left untouched, and that a direct insert,
update or delete of a household person's reply writes nothing; and by the
`rsvp_set_for()` block of `supabase/tests/tenancy_leak_suite.sql`.

## Event head counts — definer-function bypass surfaces

`supabase/migrations/20261231110000_event_head_counts.sql`. A Going answer can
carry others coming and a childcare count, one set for the household on each
date, in `event_answer_counts`. The table has no write grant, so these
functions are the only way a row changes. Its select policy gives a household
its own rows and a host nobody else's; a host reads the others' counts through
`event_attendee_counts()` ([Event attendee list](#event-attendee-list--definer-function-bypass-surfaces)).

**`rsvp_set_for()`** (above) also writes the set when given counts. It writes
only the caller's own household's set, or the caller's own when they have no
household, with the org and the household read off the caller's `profiles` row:
no parameter names either. Counts with any answer but Going are refused
(`22023`), and a refused count saves no reply.

**`event_answer_counts_check()`** — trigger function, before insert or update
on `event_answer_counts`. Refuses others above the event's limit (`HC001`),
childcare above the kids coming (`HC002`), and a rise in a count the event
doesn't ask for or on a date edited on its own (`22023`). It reads the `events`
row by the counts row's own `event_id` and `org_id`.

**`rsvps_settle_counts()`** and **`profiles_settle_counts()`** — trigger
functions, after a Going answer changes or goes, and after a person's household
or relationship changes or the person is deleted. They lower or delete the set
those people were behind, with the org and household taken from the row that
fired them.

**`event_going_people()`**, **`event_answer_counts_lock()`**,
**`event_answer_counts_settle()`** — internal helpers of the functions here.
They take an org or an event as a parameter, so EXECUTE is revoked from
everyone, `service_role` aside.

**`event_head_count_totals(_event_id, _occurrence_date)`** — EXECUTE:
`authenticated`. Read only. Returns the date's adults, kids and others coming,
and nothing about whose they are. It returns no row unless the event is in
`app_request_org_id()` and in a group the caller is in, and asks for head
counts. The childcare number is null unless `can_manage_event()` lets the
caller use the event's host tools.

Pinned by `supabase/tests/event_head_counts_suite.sql`, and by the head count
blocks of `tenancy_leak_suite.sql` and `account_deletion_suite.sql`.

## Event questions and notes — definer-function bypass surfaces

`supabase/migrations/20261231140000_event_questions_and_notes.sql`. An event's
hosts ask up to three questions and about food needs, and an answer carries a
note. No client has a write grant on the five tables that hold what people say.
Every function here sets `search_path = ''`; the ones a person calls resolve
the org from `auth.uid()` alone, never from a parameter, and are revoked from
`public` and `anon`.

**`rsvp_answer_set()`** — EXECUTE: `authenticated`. Saves one answer for each
person named, with the caller's own note and short answers, each person's food
needs and choices, and the household's others coming with their choices, all or
none. The replies and counts go through `rsvp_set_for()`, which refuses anyone
outside the caller's own household or the event's group. The writer is always
`auth.uid()`. Each question and choice must belong to the event under its own
`org_id`. It refuses a missing required answer (`EA001`) and others' choices
that don't add up (`EA002`, `EA003`). It never returns what is saved for
someone else; an empty field for another person keeps it. A question the form
does not send keeps its saved answer.

**`event_answered_questions(_event_id)`** — EXECUTE: `authenticated`. Read
only. The ids of the questions someone has answered, for a caller who
`can_manage_event()`, and an empty list for anyone else. It says nothing about
who answered.

**`event_choice_totals()`**, **`event_food_needs()`** and
**`event_attendee_choices()`**, each `(_event_id, _occurrence_date)` — EXECUTE:
`authenticated`. Read only, and no row unless the event is in
`app_request_org_id()` and the caller `can_manage_event()`. They return how many
people have each choice, the food needs of each person going, and the choices of
each household's others coming. The last names the same household or person as
`event_attendee_counts()`, because both read `event_attendee_sets()`: a hidden
person's household is not given away. `event_attendee_counts()` is remade here
on that helper with the same result.

**`event_questions_lock()`** and **`event_question_choices_lock()`** — trigger
functions. They refuse a change of kind, optional to required, and deleting a
choice once the question is answered (`EQ001`). A host can't read every answer
row they check. They read by the row's own id and `org_id` and write nothing.

**`event_answer_counts_trim_choices()`**, **`rsvps_clear_words()`** and
**`profiles_clear_words()`** — trigger functions. They delete the others'
choices a lower count leaves no room for, and the notes and short answers no
answer in the household stands beside any more. The org, household and person
come from the row that fired them.

**`event_question_answered()`**, **`event_words_settle()`**,
**`event_attendee_sets()`** — internal helpers of the functions here, not
`SECURITY DEFINER`. EXECUTE is revoked from `authenticated` as well.

**`member_without_account_link_confirm()`** is remade to move a person's food
needs and choices with their replies. Its arguments, household part, actor,
anchor and checks are as before.

`event_questions_save()`, `event_add()` and `event_ids_opening_form()` run as
the caller, so the tables' own policies decide.

Pinned by `supabase/tests/event_questions_suite.sql` and the tenancy, account
deletion and account linking suites.

## Event spots and waiting list — definer-function bypass surfaces

`supabase/migrations/20261231180000_event_spots.sql`. An event can limit the
spots on each date and set a time to reply by. A Going answer that doesn't fit
waits: its `rsvps` row keeps the status `yes` and gets a `waiting_order`. The
triggers below decide it on every write path, so a direct insert or an
installed app gets the same rules. Every function sets `search_path = ''`.

**`event_spots(_event_ids, _from, _to)`** — EXECUTE: `authenticated`. Read
only. The spots taken and the number of answers waiting on each date, never
whose they are. It returns no row for an event outside `app_request_org_id()`
or in a group the caller is not a non-pending member of.

**`my_waiting_positions(_event_ids)`** — EXECUTE: `authenticated`. Read only.
Where the caller and the people of their household stand on each waiting list.
The people are `my_household_profile_ids()` of the event's own group, so it
returns none for a caller who is not in it. The number counts every answer in
front and says nothing about whose they are. It is a member's only way to know
their number while `events.show_attendee_list` is off, since the `rsvps` policy
then keeps the other rows from them.

**`event_answers_lock(_event_id, _occurrence_date, _profile_ids)`** — EXECUTE:
`authenticated`. Takes the locks a save needs before it writes, because
`rsvp_set()` runs as the caller, who may not lock an `events` row. The event
must be in `app_current_org_id()` and in a group the caller is an active member
of, else it refuses (`42501`); the people it locks are filtered on that org. It
writes nothing and returns nothing.

**`rsvps_admit()`**, **`rsvps_lock_date()`**, **`rsvps_place()`** and
**`rsvps_free_spots()`** — trigger functions on `rsvps`. The first refuses a
new Going or Maybe after the reply-by time (`RC001`), except a host's own, and
overwrites `waiting_order` and `from_series` whatever the writer sent. The
others give a new Going its spot or its number, and move the next answers in
when one goes. The event, date and org are the row's own.

**`event_answer_counts_check()`** (above) also refuses others coming past the
spots left (`SP001`, with the spots left as its detail) and a rise after the
reply-by time (`RC002`), except in a host's own household.

**`events_free_spots()`**, **`profiles_free_spots()`** and
**`group_members_free_spots()`** — trigger functions. They move answers in
after a host changes the limit, and after someone's group, household or pending
state changes. The org is the row's own.

**`event_fill_spots()`**, **`event_place_answers()`**,
**`event_fill_person_dates()`**, **`event_date_lock()`**,
**`event_date_facts()`**, **`event_falls_on()`**, **`event_can_move_in()`**,
**`event_yes_people()`**, **`event_set_people()`** and
**`event_spots_taken()`** — internal helpers of the functions here. EXECUTE is
revoked from `authenticated` as well. `event_fill_spots()` also writes
`event_spot_notices`: one row for each person moved in and each person to tell,
with the event's own `org_id`. The person to tell is the person moved in, or,
when they have no account, the non-pending people of their household with an
account who are in the event's group.

**`event_spot_notices_claim(_org_id)`** — EXECUTE: `service_role` only. **It is
the recipient query of an email and push fan-out**, and lives in SQL, where the
Tier A guard cannot see it. `send-announcement-pushes` calls it with the id
`listActiveOrgs()` returned. The notices and every table it joins (`rsvps`,
`profiles`, `group_members`, the event through `event_date_facts()`) are
filtered on `_org_id`. It first drops a notice that is no longer true or no
longer the recipient's to hear, and one sent more than 35 days ago. It claims
at most 500, and never one already attempted. `SECURITY INVOKER`, for the same
reason as the reminder claim.

`event_going_people()`, `event_reply_counts()`, `event_attendee_sets()`,
`event_attendee_counts()`, `rsvp_set_for()` and `rsvp_answer_set()` are remade
here to leave people who wait out of every count. Their anchors and refusals
are as before. `event_attendee_counts()` also returns `waiting_order`, the
number of the answer a set stands under.

Pinned by `supabase/tests/event_spots_suite.sql` and the late-answer, tenancy,
account linking and account deletion suites.

## Answers for every date — definer-function bypass surfaces

`supabase/migrations/20261231190000_event_every_date_answers.sql`. A person can
answer every date of a repeating event. That answer is kept on the event's root
row, in `event_series_answers` and the tables beside it, and copied to each date
as an ordinary `rsvps` row marked `from_series`. Clients write none of these
tables. Every function sets `search_path = ''`.

**`rsvp_set_every_date(_event_id, _profile_ids, _status, …)`** — EXECUTE:
`authenticated`. The one client path that writes an answer for every date. The
anchor is the caller's own `profiles` row (`auth.uid()`,
`app_current_org_id()`). The event must be in that org and in a group the
caller is an active member of, and everyone named must be in
`my_household_profile_ids()` of that group, else it refuses (`42501`). No
parameter names an org. All of it is saved or none. It replaces the named
people's answers on dates that have not ended, and writes the note and short
answers under the caller alone.

**`my_household_every_date(_event_ids)`** — EXECUTE: `authenticated`. Read only.
The every-date status and first name of the caller and the people of their
household, nothing else they said. The event must be in
`app_request_org_id()`, and the people are `my_household_profile_ids()` of its
own group, so it returns none for a caller who is not in it. It is a definer
function because the `profiles` policy may hide a household member's row.

**`event_series_apply()`**, **`event_series_fill()`** and
**`event_series_restore()`** — internal. EXECUTE is revoked from
`authenticated` as well. They copy the answers for every date onto dates, fill
the dates an event gained, and put an every-date answer back on a date whose own
answer was cleared. They write rows of other people; the org is the event's or
the row's own, on every row read and written.

**`rsvps_restore_every_date()`**, **`event_series_answers_ended()`**,
**`event_series_words_ended()`**, **`profiles_settle_every_date()`** and
**`events_fill_every_date()`** — trigger functions. They run the restore on any
delete of a date's answer, take back what an ended every-date answer or note had
filled on dates that have not ended, settle a household's numbers when its
people change, and move the answers when an event's dates change. The org is the
row's own.

**`event_date_times()`**, **`event_open_dates()`**, **`event_series_lock()`**,
**`event_series_hold()`**, **`event_series_yes_people()`**,
**`event_series_counts_settle()`** and **`event_words_mark()`** — internal
helpers, `SECURITY INVOKER`, revoked from every client role.

**`private.event_series_fill_all()`** — `SECURITY INVOKER`, run by the
`fill-every-date-answers-nightly` cron job as its owner. It goes through every
church's repeating events that have an answer for every date and calls
`event_series_fill()` on each, which takes the org from that event. It sends
nothing and makes no request.

`rsvps_admit()`, `rsvps_lock_date()`, `event_place_answers()`,
`event_fill_spots()`, `event_answers_lock()`, `event_answer_counts_check()`,
`event_answer_counts_settle()`, `rsvps_clear_words()`, `rsvp_set_for()` and
`member_without_account_link_confirm()` are remade here to know these answers.
Their anchors are as before. The setting `app.event_series_write`, which lets
an every-date answer past the per-date refusals, is set only inside
`event_series_apply()`, and inside `event_fill_spots()` while it raises
childcare for kids who got a spot. `events_fill_every_date()` sets it to `moved`
while it takes filled answers off days the event no longer falls on, which lets
the delete through `rsvps_restore_every_date()`. `app.event_series_others`, the
others each household brings, is set only inside `event_series_apply()` and read
by `event_place_answers()`, which clears it and answers in
`app.event_series_no_room` with the households whose others don't fit. A client
has no way to set any of them through the API, and
`rsvps_admit()` overwrites `from_series` whatever a client sends.

`event_falls_on()`, `event_date_facts()`, `event_yes_people()`,
`event_going_people()`, `event_set_people()` and `event_spots_taken()` are remade
in plpgsql for speed. What they read, and who may run them, is as before.

Pinned by `supabase/tests/event_every_date_suite.sql` and the spots, tenancy,
account linking, account deletion and scheduled jobs suites.

## Answers told to hosts — definer-function bypass surfaces

`supabase/migrations/20261231220000_event_answer_notices.sql`. When a person's
answer changes, the event's hosts are told, each by their own choice. Clients
write none of the tables. Every function sets `search_path = ''`.

**`event_answer_choice_set(_event_id, _choice)`** — EXECUTE: `authenticated`.
The one client path that writes a choice. It writes the caller's own row alone
(`auth.uid()`), for an event in `app_current_org_id()` that the caller can
manage, else it refuses (`42501`). A date's id is resolved to its series.

**`event_answer_save_start(_event_id, _date, _people)`** and
**`event_answer_save_end()`** — EXECUTE: `authenticated`, because `rsvp_set()`
runs as the caller. The first keeps the named people's answers, as they stand,
in a setting that ends with the transaction; the second compares them with the
answers then and writes a row for each that differs. They take no answer as
input, and a client's call is a transaction of its own, so calling either alone
writes nothing. The event must be in `app_current_org_id()`, and the rows carry
its `org_id`.

**`event_answer_log()`** — internal; EXECUTE is revoked from `authenticated` as
well. Writes one change and a row for each host to tell: the people
`event_chat_host()` names, not pending, with an account, whose choice isn't Off
and whom a push or an email can reach. Everything is filtered on the event's own
`org_id`.

**`rsvps_log_move_in()`**, **`event_answer_tells_pause()`** and
**`event_answer_tells_gone()`** — trigger functions. The first writes down a move
in from the waiting list. The second drops what a host was not told yet when the
event, or a date edited on its own, stops asking for RSVPs, or when the host is set to pending or turns off the
last switch that reaches them. The third takes back waiting emails that name a
person whose account is deleted. The org is the row's own.

`rsvp_set()`, `rsvp_set_for()` and `rsvp_set_every_date()` are remade to call the
pair above. Their arguments, anchors and refusals are as before.

**`event_answer_claim(_org_id, _mode, _before, _limit, _skip_hosts)`** — EXECUTE:
`service_role` only. **It is the recipient query of a push and email fan-out**,
and lives in SQL, where the Tier A guard cannot see it. `send-announcement-pushes`
calls it for `each` and `send-event-reminders` for `daily`, with an id
`listActiveOrgs()` returned. Every table it reads is filtered on `_org_id`. It
checks again that the person is a host and not pending, that their choice still
stands, that the date answered asks for RSVPs and is still to end, and that
whoever answered is still a member of the group. `event_answer_stamp()`,
`event_answer_settle()`, `event_answer_release()`, `event_answer_drop()` and
`event_answer_email_take_back()` mark, finish or hand back what it claimed, and
`event_answer_totals()` counts a date's answers for the daily email, all on
`_org_id`. `event_answer_settle()` queues the email in the same transaction that
marks the notice told, for the host its rows name. All are `SECURITY INVOKER`
and `service_role` only, for the same reason as the reminder claim.

`queued_event_emails_prune(_org_id)` also calls `event_answer_emails_prune()`,
which takes back a waiting email about answers that no longer holds, and
`event_answer_changes_prune(_org_id, _before, _limit)` deletes changes past their
time for `clean-up-expired-data`.

Pinned by `supabase/tests/event_answer_notices_suite.sql`, with a second church's
event and people in the fixture, and the tenancy and account deletion suites.

## Invitations to a new event — a definer trigger and service-key functions

`supabase/migrations/20270101060000_event_invitations.sql`. When a new event is
added with "Tell the group" on, the members of its group are each sent one
invitation. Clients write neither table and read neither. Every function sets
`search_path = ''`.

**`event_add_and_tell(_event, _questions, _tell_group)`** — EXECUTE:
`authenticated`. `SECURITY INVOKER`. It notes the new event's id in a setting
that ends with the transaction and calls `event_add()`, whose row security and
checks decide whether the caller may add the event at all. It takes no org and
names no recipient.

**`events_start_invitation()`** — trigger function, after insert on `events`,
for a row with no `series_id`. `SECURITY DEFINER`, because no client has a
grant on `event_invitations`; EXECUTE is revoked from `public`, `anon` and
`authenticated`. **It writes an org-owned table**: one `event_invitations` row
carrying the inserted event's own `org_id` and `auth.uid()` as the person who
added it. It writes only when the transaction's setting names this row's id,
there is a signed-in caller, the start is still to come and the event isn't
cancelled. The insert it follows already passed the `events` policies as the
caller, so only a person who can add the event can cause a row; an update, a
second save of the same id, a date saved on its own and a restore fire nothing.
No org or person comes from a parameter.

**`event_invitations_open(_org_id)`**, **`event_invitation_claim(_org_id,
_event_id, _limit, _skip_profiles)`** and **`event_invitation_mark(_org_id,
_event_id, _profile_ids, _state, _email_after)`** — EXECUTE: `service_role`
only, `SECURITY INVOKER`. **The claim is the recipient query of a push and
email fan-out**, and lives in SQL, where the Tier A guard cannot see it.
`send-announcement-pushes` calls each with an id `listActiveOrgs()` returned,
and every table they read or write is filtered on `_org_id`; an event of
another church raises. On its first pass the claim fixes the list: the members
of the event's group, on `org_id` + `group_id`, with an account and not
pending, without the person who added the event. Each later pass drops a person
who left the group or became pending, and closes the invitation when the event
has started or its first date is cancelled or deleted. The people it names from
a household are those without an account in the same `org_id`, the same
household and the event's group, with no answer for the first date. It returns
the event's title, place and times and never its meeting link or passcode.
They are not `SECURITY DEFINER` because the service key already bypasses RLS,
for the same reason as the reminder claim.

Pinned by `supabase/tests/event_invitations_suite.sql`, with a second church's
event, people and household in the fixture, and the tenancy and account
deletion suites.

## Event items — definer-function bypass surfaces

`supabase/migrations/20270101100000_event_items.sql`. An event has a list of
things to bring and jobs to do, "What's needed". The four tables,
`event_items`, `event_item_dates`, `event_item_signups` and
`event_item_notices`, have no client grant and no permissive policy, so every
read and write is one of the functions below. Every function sets
`search_path = ''`, resolves the church from `app_request_org_id()` and the
caller from `auth.uid()`, and takes no org as a parameter; each row written
carries the `org_id` of the event or item it found there.

**`event_items_list(_event_id, _date)`** — EXECUTE: `authenticated`. Read
only. One date's list for a non-pending member of the event's group, and null
for anyone else: a pending person, someone outside the group, another church.
Items come with how many each needs and has. Sign-ups come with names and notes
for someone `can_manage_event()` allows and, while the event's
`show_attendee_list` is on, for members; otherwise a member gets only their own
sign-ups and their household's. A household is named by `family_name` as
stored, with its adults' first names only when another household in the group
has the same name; a person hidden from the directory is never named with a
household.

**`event_item_assign_choices(_event_id, _item_id, _date)`** — EXECUTE:
`authenticated`. Read only. The non-pending members of the event's group, for
someone `can_manage_event()` allows; no rows for anyone else.

**`event_item_sign_up(_item_id, _date, _for_household, _note)`**,
**`event_item_note_set(_signup_id, _note)`** and
**`event_item_signup_remove(_signup_id)`** — EXECUTE: `authenticated`. **They
write an org-owned table.** The item or sign-up is found under
`app_request_org_id()`, and the caller must be a non-pending member of its
group. A sign-up is the caller's own, or their household's: the household is
the caller's own `profiles.family_id`, never a parameter, and
`my_household_profile_ids()`, the rule for who answers an event for a
household, must name the caller in that group. Only the person on a sign-up, or
someone who can act for its household, changes its note; a host never does. A
host can remove any sign-up of their event.

**`event_item_add(...)`**, **`event_item_change(...)`**,
**`event_item_delete(...)`**, **`event_item_signup_count(...)`**,
**`event_item_assign(_item_id, _date, _profile_id)`** and
**`event_members_add_items_set(_event_id, _on)`** — EXECUTE: `authenticated`.
**They write org-owned tables.** Each asks `can_manage_event()` for the event
the row belongs to. A member adds an item only while the event's
`members_add_items` is on, and changes or deletes only an item they added while
nobody else is on it. The person a host assigns must be a non-pending member of
the event's group in the same `org_id`; one from another church or group is
refused. `event_item_assign()` writes the `event_item_notices` row with the
item's own `org_id`, the assigned person and `auth.uid()` as the host.
`event_members_add_items_set()` updates one column of the event's own row.

Every write but the switch refuses a date that has ended, is cancelled or is
deleted (`IT003`).

**`event_item_signups_admit()`** — trigger function, before insert on
`event_item_signups`. `SECURITY INVOKER`. It holds the item's row, then reads what
the date has of the item, so a change a host saved while it waited counts. It
refuses a sign-up past the number needed (`IT001`), and one on a date the item
was deleted from or for an item deleted from every date (`22023`), for every
writer, the service role included.

**`event_item_signups_cant_go()`** (after an `rsvps` answer becomes Can't go),
**`event_item_signups_left_group()`** (after a `group_members` row goes),
**`event_item_signups_left_household()`** (after `profiles.family_id` changes)
and **`events_delete_date_items()`** (after one date of a repeating event is
deleted) — trigger functions. `SECURITY DEFINER`, because no client has a grant
on the tables; EXECUTE is revoked from `public`, `anon` and `authenticated`.
**They delete from an org-owned table**, only rows that match the `org_id` of
the row that fired them, and take nothing from a caller.

**`event_item_notices_claim(_org_id, _limit, _skip)`**,
**`event_item_notices_mark(_org_id, _signup_ids, _state, _email_after)`** and
**`event_item_notices_prune(_org_id)`** — EXECUTE: `service_role` only,
`SECURITY INVOKER`. **The claim is the recipient query of a push and an
email**, and lives in SQL, where the Tier A guard cannot see it.
`send-announcement-pushes` and the cleanup job call each with an id
`listActiveOrgs()` returned, and every table they read or write is filtered on
`_org_id`. The claim first deletes a notice whose date ended, was cancelled or
was deleted, or whose person left the group, became pending or has no account.
It returns the assigned person's address and choices, the host's name, the
item, and the event's title, place and times, never its meeting link or
passcode.

`member_without_account_link_confirm()` now also gives the account the
sign-ups a host gave the member, on the request's own `org_id`.

Pinned by `supabase/tests/event_items_suite.sql`, with a second church in the
fixture, and the tenancy, account deletion and member link suites.

## Cancelling and restoring events — definer-function bypass surfaces

`supabase/migrations/20261231230000_event_cancel_restore.sql`. A host cancels an
event, or one date of a repeating event, and restores it until it starts. Every
function sets `search_path = ''`. None takes an org.

- **`event_cancel(_event_id, _occurrence_date)`** and
  **`event_restore(_event_id, _occurrence_date)`** — EXECUTE: `authenticated`.
  The only client path that sets or clears the marks. The anchor is the caller's
  own `profiles` row (`app_current_org_id()`): the event's root row must be in
  that org, and the caller must pass `can_manage_event()`, asked again once the
  row is locked. Every row they write carries that org. They write no answer and
  no notice; a restore can move people in from a waiting list, who are told as
  usual. A restore deletes other people's `event_removals` rows for what came
  back, and returns nothing about them.
- **`event_remove_from_calendar(_event_id, _occurrence_date)`** — EXECUTE:
  `authenticated`. Writes one `event_removals` row for `auth.uid()` alone, for a
  cancelled event in the caller's org and group. A definer because nobody may
  write that table directly.
- **`cancelled_events(_group_id)`** — EXECUTE: `authenticated`. Read only: what
  the caller can still restore. `app_current_org_id()` and `can_manage_event()`
  decide each row, so `_group_id` only narrows the list. It says nothing about
  who removed what.
- **`event_series_thaw()`**, **`events_refuse_cancelled()`**,
  **`event_questions_refuse_cancelled()`**, **`events_cancelled_dates_follow()`**
  and **`rsvps_refuse_cancelled()`** — internal, revoked from every client role.
  The last four are triggers that refuse a client's write to what is cancelled
  (`EC001`, `EC002`) or keep the marks right when an event's dates change. Their
  org is the row's own.

**Service-key only, SECURITY INVOKER**, EXECUTE: `service_role` alone:
`event_date_is_on(_org_id, _event_id, _occurrence_date)`, which the reminder job
asks just before each email and before each page of phone notices, and
`queued_emails_due(_org_id, …)`, which picks the queued emails that may go and
leaves out one about a cancelled date. Both compare `_org_id` with every row
they read; the job binds it to the `forEachOrg()` church.
`event_date_state()` and `event_date_is_cancelled()` are helpers that
`event_notice_claim()` and `queued_event_emails_prune()` use.

`app_reads_cancelled_events()` reads a request header and no table. It is not a
boundary; see "Older apps don't see cancelled events" in
[`tenancy-model.md`](tenancy-model.md).

`event_answers_lock()`, `event_series_answers_ended()`,
`event_series_words_ended()`, `events_fill_every_date()`,
`event_notice_claim()` and `queued_event_emails_prune()` are remade here to know
a cancelled date. Their anchors are as before.

Pinned by `supabase/tests/event_cancel_restore_suite.sql` and the tenancy suites.

## Messages from hosts — definer-function bypass surfaces

`supabase/migrations/20270101030000_event_host_messages.sql`. A host writes to
the people of one date. No client role has any privilege on `event_messages` or
`event_message_readers`; the functions here are the only way in. Every function
sets `search_path = ''`, and each resolves the church from
`app_current_org_id()` and asks `can_manage_event()` or `is_group_member()`
itself.

**`event_message_count(_event_id, _date, _choice)`** — EXECUTE: `authenticated`.
For the event's hosts, else `42501`. Returns two numbers and nothing that says
who they are, because a split by household could show who is in a hidden person's
household.

**`event_message_start(_event_id, _date, _choice, _body, _request_id)`** —
EXECUTE: `authenticated`. The one client path that writes a message. Checks the
host, that the date asks for RSVPs and that the caller has an email address, then
stores the message and its readers with the event's own `org_id`. It returns the
event's details, never a reader. The same `_request_id` with the same choice and
text finds the stored message, so a retry sends nothing twice; with other text it
is refused. It locks the event's row first, so a date edited at the same moment
waits and takes the message with it.

**`event_messages_sent(_event_id, _date)`** — EXECUTE: `authenticated`. For the
event's hosts, else `42501`. The text, the choice, the numbers and the sender's name; no
reader and no person's id.

**`event_messages_received(_event_id, _date)`** — EXECUTE: `authenticated`. The
caller's own messages, while they are in the group. It names a person without an
account only while they are in the caller's household, and nobody else who got it.

**`event_message_place(_message_id)`** — EXECUTE: `authenticated`. Where a
message's date is now, for a reader or a host of the event; anyone else gets
nothing, as for a message that does not exist. A cancelled date still opens, and
only a deleted one has nowhere to.

**`event_message_target()`, `event_message_page()`, `event_message_people()`,
`event_message_audience()`, `event_message_reach()`, `event_messages_about()`,
`event_step_of()`, `event_step_day()`, `event_schedule_step()`,
`event_schedule_day()`** — internal; EXECUTE is revoked from `authenticated` as
well. `event_message_audience()` chooses who gets a message, and the count and
the send both read it. `event_message_page()` finds the edited date's own row for
both. `event_message_target()` leaves out a deleted date and finds a cancelled
one, by its row or by the event and its day. Every table is filtered on the
event's own `org_id`.
`event_message_reach()` answers whether a push or an email can reach one person;
it filters on the `_org_id` it is given, and `service_role` may execute it,
because `event_message_outbox()` calls it as the invoker.

**`events_keep_series_step()`** and **`events_message_dates()`** — trigger
functions on `events`, which keep each message with its date when an event or one
of its dates moves. The org is the row's own.

**`events_message_steps()`** — trigger function on `events`, `SECURITY DEFINER`,
EXECUTE revoked from every client role. It runs when an event's repeat frequency
or interval changes, and writes `event_messages` and the event's own dates in
`events`: the first date's messages stay with the first date, and any other stays
on its day. The org is the changed row's own, on every read and write.

**`event_message_outbox(_org_id, _message_id)`** — EXECUTE: `service_role` only,
`SECURITY INVOKER`. **It is the recipient query of a push and email fan-out**, and
lives in SQL, where the guard cannot see its body, so its call in
`lib/events/sendMessage.ts` is pinned as Tier A. Every table it reads is filtered
on `_org_id`. `event_message_mark()` and `event_message_finish()` write down what
became of each reader and fix the numbers, on `_org_id` too.

`member_without_account_link_confirm()` is remade to also move the member's place
in `event_message_readers.about` to the account they are linked to. Its arguments,
anchors and refusals are as before.

Pinned by `supabase/tests/event_host_messages_suite.sql`, with a second church's
event and people in the fixture, and the tenancy and account deletion suites.

## Moving an event's dates — definer-function bypass surfaces

`supabase/migrations/20270101010000_event_dates_move.sql`. Everything stored for
a date of an event is kept by event and day. When the event moves to other days,
whoever writes it, these rows follow. Every function sets `search_path = ''`. No
client role may execute any of them but `event_dates_moving()`, which reads a
setting and no table, because the triggers' conditions run as the writer.

- **`events_move_dates()`** — trigger on `events`. Moves the answers, what was
  said with them, removals, notices and reminder records of one event to its new
  days, for every person, those pending or no longer in the group included. The
  event and its `org_id` are the changed row's own, and
  **`event_dates_rekey()`** filters each table `event_dated_tables()` names on
  both. It tells nobody and admits nobody from a waiting list: the setting
  `app.event_dates_move`, on only while it runs, holds back those triggers.
- **`events_refuse_series_place()`** — trigger. Refuses a client's write (`42501`)
  to the three columns that say where a date edited on its own stands in its
  series.
- **`event_day_of_slot()`**, **`event_slot_of_day()`**, **`event_spare_day()`**,
  **`event_dates_moving()`**, **`event_dated_tables()`** and
  **`event_key_is_before()`** — helpers. The last is for the two prune functions,
  `service_role` only, and reads `events` on `_org_id`.

`events_fill_every_date()`, `event_reminder_passes_prune()` and
`event_answer_changes_prune()` are remade here. Their anchors are as before.

Pinned by `supabase/tests/event_dates_move_suite.sql`, with a second church in
the fixture.

## Telling people an event changed — definer-function bypass surfaces

`supabase/migrations/20270101020000_event_change_notices.sql`. A host who
changes, cancels, restores or deletes an event can tell the people who are
going, maybe or on the waiting list. No client role has a grant on
`event_notices`, `event_notice_dates` or `event_notice_readers`, so nobody, a
church admin included, can read who was told. Every function sets
`search_path = ''`.

- **`event_act(_action, _event_id, _occurrence_date, _change, _note, _request_id, _tells)`**
  — EXECUTE: `authenticated`, **`SECURITY INVOKER`**. The write runs under the
  caller's own policies and triggers. The group, the series and the org come from
  the event, and a key of `_change` that is not on its list is refused (`22023`).
  Everything is one transaction: a refused write keeps no notice. With `_tells`
  false it tells nobody; that is how one date is saved quietly.
- **`event_notice_open()`** and **`event_notice_close()`** — EXECUTE:
  `authenticated`, because `event_act()` runs as the caller. The first takes the
  event in `app_current_org_id()` and asks `can_manage_event()`, or
  `can_delete_event()` for a delete, else `42501`. The second refuses unless the
  first ran in the same transaction, so a client calling either alone sends and
  learns nothing. The people are read from the database, all on the event's
  `org_id`: active members of its group, with a person without an account told
  through their household.
- **`event_tell_check()`** — EXECUTE: `authenticated`, `SECURITY INVOKER`. Runs
  `event_act()` and takes it back. It answers one of three words, from answers
  alone, never from who can be reached.
- **`event_notes(_event_id, _occurrence_date, _whole)`** — EXECUTE:
  `authenticated`. Read only: the notes `auth.uid()` was told, in
  `app_current_org_id()`, while they are an active member of the group.
- **`my_event_notes()`** and **`event_notice_result(_request_id)`** — EXECUTE:
  `authenticated`. Read only, the caller's own notices: their words for the data
  download, and whether a send ended.
- **`event_notice_pick()`**, **`event_notice_state_dates()`**,
  **`event_has_date_on()`** and **`event_slot_after()`** — internal, revoked from
  every client role.
- **`events_delete_date_notes()`** — trigger. Deletes a date's notes with the
  date. The org is the row's own.

**`event_notice_outbox(_org_id, _notice_id)`** — EXECUTE: `service_role` only.
**It is the recipient query of a push and email fan-out**, pinned as Tier A at its
one call site. Every table it reads is filtered on `_org_id`.
`event_notice_mark()` and `event_notice_finish()` record how each send went, and
`event_notices_prune()` deletes what is no longer needed for
`clean-up-expired-data`, all on `_org_id`. All four are `SECURITY INVOKER` and
`service_role` only.

Pinned by `supabase/tests/event_change_notices_suite.sql`, with a second church's
host and people in the fixture, and the tenancy and account deletion suites.

## Event notice claim — service-key only, SECURITY INVOKER

`event_notice_claim(_org_id, _event_id, _occurrence_date, _edited_id, _remind,
_ask, _after, _limit)` (`20261231210000_requests_to_answer.sql`) is what the
`send-event-reminders` job calls for each date due, a page at a time, before it
pushes or mails anyone. It starts the pass for that date when it has none,
fixing who is told and what, then claims the unsettled rows atomically and
returns the people, their choices and the names to give them. **It is the
recipient query of a push and email fan-out**, and it lives in SQL, where the
Tier A guard cannot see it (the guard pins the job's `events` read instead), so
its body is the boundary: the event's own `events.org_id` is compared with
`_org_id` and a mismatch raises `ER001` before any write; `_edited_id`, the row
of a date edited on its own, must be a date of that event in the same org or
the call raises `ER001`; and every table it joins (`profiles`, `rsvps`,
`event_series_answers`, `group_members`, `notification_choices`) is filtered on
`_org_id`. Who it returns, all of them current members of the event's group
with an account and not pending:

- a reminder: an answer of Yes or Maybe for that date that is not on its
  waiting list;
- a request to answer: no answer for that date, and none for every date;
- a household message: someone in the same `family_id`, without an account and
  in the group, has no answer. The names are of the reader's own household
  only.

For a cancelled date it returns nobody and records what was due as handled, so
a restore sends nothing late; a list made before the cancel stays as it was.

Each claim checks the person and their answer again, so one who answered, left
or became pending since the list was fixed is not returned. It gives an email
address or null, since a push needs none. EXECUTE: `service_role` only.
`SECURITY INVOKER`, for the same reason as the serving claim. The tables it
writes, `event_reminder_passes` and `event_reminder_sends`, carry the
restrictive isolation floor and no permissive policy or client grant. Pinned by
`supabase/tests/event_requests_suite.sql` and `event_reminder_suite.sql`, with a
second church's event and people in the fixture.

`event_reminder_claim(_org_id, _event_id, _occurrence_date, _reply_event_id)`,
the claim before it, keeps its signature and grant, returns nobody and writes
nothing: a job still on the older code during a deploy cannot start a pass with
the wrong list.

`queued_event_emails_prune(_org_id)` (same migration) runs before the email
queue is read, once per church. It deletes that church's queued event emails
that should no longer go: the date is deleted or no longer one of the event's (a
cancelled one's emails stay, for a restore), a request's reply-by date
has passed, the reader left, became pending or turned that email off, or
someone it asks about has answered. Every row it reads or deletes is filtered
on `_org_id`. EXECUTE: `service_role` only, `SECURITY INVOKER`.

Four `SECURITY DEFINER` trigger functions in the same migration keep
`notification_choices` and the older columns equal:
`notification_choices_start()` (a new profile gets its row),
`notification_choices_from_profile()`, `notification_choices_from_phone()` and
`notification_choices_mirror()`. Each takes the org and the person from the row
that changed, sets `search_path = ''`, and has EXECUTE revoked from every
client role. They write only that person's own rows. Pinned by
`supabase/tests/notification_choices_suite.sql`.

`event_reminder_passes_prune(_org_id, _before, _limit)` (same migration) is
the nightly job's bounded delete for those passes, a copy of
`serving_reminder_passes_prune()` on `occurrence_date`, with the same grant
and the same `_org_id` filter on every row it reads and deletes.

`private.event_reminder_cutover(_at)` (same migration) runs once, in the
migration, as its owner: it writes an empty pass for every event row the last
firing without a sent record had already mailed, each stamped with the row's
own `org_id`. No client or job can call it.

## Person deletion RPC — a definer-function bypass surface

`delete_person(_person_id, _org_id, _anonymous_request_ids, _hidden_comment_ids)`
(first `20261113000000_delete_person.sql`; the current body is in
`20261231030000_report_context_and_removals.sql`) runs every database step of deleting a
person in one transaction: refusing a platform operator and the last church
admin, serving dates, sign-up records, household entries, and the
`auth.users` row, which cascades to the profile, through it to the person's
`serving_reminder_sends` and `event_reminder_sends` rows, and to the fund
rules below (`20261115000000_fund_recipients_in_group.sql`). EXECUTE: `service_role` only,
reached from `deletePerson()` in `lib/account/deletion.ts`.

Whether the household goes, and where each fund ends up, come from
`person_deletion_outcomes()` (below), the same answer the confirmation shows.
After the profile delete it checks every fund ended as that answer said, and
otherwise raises `AD003`, which rolls the whole delete back. `AD003` means
either that the fund rules and `person_deletion_outcomes()` disagree, or that a
fund's recipient or the second person's group membership changed while the
delete ran; a retry resolves the second.

An anonymous prayer request in the hashed form has no `author_id`, so the
cascade cannot reach it, and the database cannot compute the hash. The caller
passes the ids it matched with the key as `_anonymous_request_ids` (default
empty). The function deletes only rows among them that belong to the target's
church, are anonymous and carry no `author_id`; an id that is by-name, still
names its author, or is in another church is ignored. Which of the church's
hashed rows are the person's is the caller's word, which is why EXECUTE stays
`service_role` only.

A prayer comment posted with the name hidden has no `writer_id` either, only a
`writer_hash`. The caller passes the ids it matched with the key as
`_hidden_comment_ids` (default empty), and the function deletes only comments
among them in the target's church that carry no `writer_id`. Named comments go
with the profile through `prayer_comments`' composite writer foreign key, and
every comment on one of the person's requests with that request.

Their `group_invite_uses` rows stay, because `max_uses` counts them and deleting
one would make a used-up link live again. The function clears what identifies the
person: the address, the request link, and `profile_id` through its foreign key. A
`signup_sent` row must carry an email by its check constraint, so it holds the
placeholder `deleted`, which can't equal an address because
`group_invite_redeem()` requires an `@`.

`SECURITY DEFINER` bypasses RLS, so **the org checks in the body are the tenant
boundary.** The org comes from the target's `profiles` row. `_org_id` is only
compared with it, and a mismatch gets the same `AD001` as nobody at all. Every
statement filters on that org, except the writes to `auth.users` and the read of
`storage.objects`, which have no `org_id` and are keyed on the target's own id
and on row ids already scoped to the org.

The rows the person's devices sent stay, as ciphertext: the function deletes
their `devices`, which clears `mls_messages.sender_device_id` through its
foreign key, and the profile's cascade deletes their `mls_message_senders`
rows; deleting the devices takes their key packages and any welcome waiting for them, and
the `devices` and membership triggers queue their removal in each conversation
they were in. It returns as `message_photo_keys` every object in
`message-photos` they uploaded under the org's `messages/` prefix, found by
Storage's `owner_id` since no row names a file, and records each key in
`storage_cleanup_pending` with the target's org; `deletePerson()` removes those
files through `removeMessagePhotoObjects()`, and the nightly
`clean-up-expired-data` job retries any it could not (see "Pending file
removals"). `photo_keys` stay the `avatars` bucket's. Their
`conversation_members` and `blocked_people` rows are deleted, each filtered on
the org. A report they filed stays with `reporter_id` cleared, and a report on
something they sent with `sender_profile_id` cleared. What they sent with
their reports goes: it returns as `report_photo_keys` every object in
`report-photos` under `<org_id>/reports/<report id>/` for a report whose
`reporter_id` is the person, found by the report and not by who uploaded the
file, records each key in `storage_cleanup_pending` the same way, and
`deletePerson()` removes those files through `removeReportPhotoObjects()`; and
it deletes those reports' `reported_message_context` rows, filtered on the org,
before the profile goes and the foreign key clears `reporter_id`. A copy of an
earlier message the person sent, in someone else's report, stays with
`sender_profile_id` cleared. Pinned by
`supabase/tests/messages_deletion_suite.sql` and, for the report photos and
earlier-message copies, `supabase/tests/messages_reports_suite.sql`.

**Its owner needs `DELETE` on `auth.users`.** `postgres` holds it through a grant
in Supabase's own database image
(`GRANT ALL ON ALL TABLES IN SCHEMA auth TO postgres`), and Supabase's restriction
on writing to its managed schemas names only their migration tables. The migration
stops the deploy if the role running it lacks the privilege.

The grant matrix, each refusal, the row counts and a rollback forced at the last
step are pinned by `supabase/tests/account_deletion_suite.sql`.

## Person deletion outcomes — a definer-function bypass surface

`person_deletion_outcomes(_person_id, _org_id)`
(`20261125000000_household_and_deletion_rules.sql`) says what deleting a person
does to each fund they receive gifts for (passed on to the second person, or
waiting for a recipient) and to their household (stays, or goes with the people
listed in it). Read-only (`STABLE`, no writes). Called by `delete_person()` and
by `loadDeletionSummary()` in `lib/account/deletion.ts`, so the confirmation and
the delete can't describe different outcomes. EXECUTE: `service_role` only.

`SECURITY DEFINER` bypasses RLS, so **the org checks in the body are the tenant
boundary.** The org comes from the target's own `profiles` row; `_org_id` is
only compared with it, and a mismatch or an unknown person returns null. Every
read filters `org_id` on that org, and the joins to `groups`, `group_members`
and `profiles` carry it through the composite keys. It returns fund, group and
person names; the confirmation reduces them to counts for a church admin. The
fund rule it reports is the one `giving_fund_recipients_guard()` applies.
`search_path = ''`, revoked from `public, anon, authenticated`. Pinned by
`supabase/tests/deletion_outcomes_suite.sql`.

## Fund recipient triggers — definer-function bypass surfaces

`20261115000000_fund_recipients_in_group.sql` adds two `SECURITY DEFINER`
trigger functions that write `giving_funds`, and a backfill function. All three
`set search_path = ''`, schema-qualify everything and revoke EXECUTE from
`public`, `anon` and `authenticated`; none takes a parameter.

- `giving_fund_recipients_guard()` — `BEFORE INSERT OR UPDATE OF steward_id,
  co_steward_id, group_id, org_id, needs_review` on `giving_funds`. Reads the
  row's own `group_id` and `org_id`, and refuses a named person who has no
  `group_members` row with both, which also refuses another church's person, or
  who is pending. It takes `FOR KEY SHARE` on the membership row it reads, so a
  removal running alongside the write can't miss the fund. Every loss of a
  recipient reaches it as `steward_id` going null, whichever path caused it:
  promotes a second person still in the group and not pending, empties the
  second slot and `steward_role`, and sets `needs_review`. Refuses clearing
  `needs_review` unless `has_group_permission(old.group_id, 'giving')`, which reads
  `auth.uid()`; there is no exemption for a null `auth.uid()`, so the service
  role can't confirm a fund either. A check constraint,
  `giving_funds_no_recipient_needs_review`, keeps a fund with no recipient
  flagged.
- `group_member_removed_leaves_funds()` — `AFTER DELETE OR UPDATE OF group_id,
  profile_id, org_id` on `group_members`. Org and group come from the `OLD`
  membership row, and both updates filter on them. Returns without writing when
  the membership still exists.
- `giving_funds_apply_recipient_rules()` — the deploy's backfill, kept so pgTAP
  can prove it. `SECURITY INVOKER`, also revoked from `service_role`, so only
  the migration role runs it. Each row's own `org_id` scopes its membership
  check, and only a person outside the fund's group matches, so a second run
  changes nothing.

`delete_person()` doesn't write `giving_funds`: its profile delete reaches
the same rules through the composite foreign keys (`on delete set null
(steward_id)`) and the membership trigger, in either firing order. Proved in
`supabase/tests/giving_recipients_suite.sql`.

## Group membership helpers — SECURITY DEFINER (`is_group_member`, `is_group_leader`, `is_team_lead`)

The group model (`20260926000000_group_model_foundation.sql`) introduces the
first within-org visibility boundary: rows on `groups`, `group_members`,
`group_labels` and `group_member_labels` are readable by members of that
group and writable by its leaders (org admins pass every arm); the parts of
the job a leader can give a member go through `has_group_permission()`, below
under "Group permissions", which calls `is_group_leader()` first. The RLS
policies resolve membership through three `SECURITY DEFINER` helpers, each
`STABLE`, `set search_path = ''`, and resolving the caller from `auth.uid()`
**only** — the id argument names the group or team, never the principal:

- `is_group_member(_group_id)` — a `group_members` row for `auth.uid()` in
  the given group.
- `is_group_leader(_group_id)` — the same row with `role = 'leader'`. This
  replaces the pre-group-model helper of the same name, which had team-lead
  semantics; that helper lives on as `is_team_lead`.
- `is_team_lead(_team_id)` — a `team_members` row for `auth.uid()` on the
  given team with `is_leader = true`. The seven serving policies
  (`serving_signups` create/delete, `serving_signup_attendees` remove,
  `serving_broadcasts` view/log, `serving_team_settings` insert/update) and
  `serving_signup_create()` call it.

Each also joins the caller's `profiles` row and requires `role <> 'pending'`
(`20261102000000_pending_ends_group_access.sql`): a person moved back to
pending keeps their rows but passes no arm until they are approved again,
and `serving_signup_create()` applies the same check to its direct
`team_members` arm.

Every body carries `org_id = public.app_current_org_id()`, so a membership
row in another org never counts — `schema_tenancy_lint.sql` check 4 sees
that predicate; the org equality itself is what keeps a caller-supplied id
from resolving another tenant's row. EXECUTE: revoked from `public` and
`anon`, granted to `authenticated` (the policies that call them are all
`to authenticated`).

`is_serving_signup_attendee(_signup_id)` (`20261110000000_serving_signup_attendee_cancel.sql`)
has the same shape and grants: a `serving_signup_attendees` row for
`auth.uid()` on the given signup, with the same org predicate and non-pending
check. It is read-only; the `serving_signups` delete policy calls it, and so does
that table's select policy, for a date the caller is on themselves. It
exists because that policy cannot read the attendee table directly: the attendee
select policy reads `serving_signups`, and Postgres raises 42P17 when policy
expansion revisits a relation, whichever command the second policy is for.
`supabase/tests/serving_cancel_suite.sql` pins its grants and each cancel arm's
row count.

`group_model_backfill()` — the one-group-per-org data migration — is
deliberately **not** `SECURITY DEFINER` and has no client grant (EXECUTE
revoked from `public`, `anon`, `authenticated` and `service_role`): it
exists as a function only so `supabase/tests/group_model_suite.sql` can run
the same logic the migration ran against fixture orgs. It is idempotent
and asserts its own enrolment and leader counts. Grants, org checks and the
within-org boundary are pinned by that suite and by `idor_suite.sql`.

`group_content_backfill()` (`20261017000000_group_scoped_content.sql`) was
its content-layer twin, with the same shape: plain `plpgsql`, no client
grant. It ran once inside that migration and was dropped by
`20261123000000_database_tidy_up.sql` with the call fields it moved.
`supabase/tests/group_scope_suite.sql` pins the NOT NULL and composite FKs,
the policy shapes and the member / leader / org-admin read and write matrix.

The content policies themselves gate on `is_group_member(group_id)` for reads
and `has_group_permission(group_id, <permission>)` for writes — see "Group visibility" in
[`tenancy-model.md`](tenancy-model.md). `giving_can_manage_fund(_fund_id)`
now resolves the fund's group and admits whoever holds the group's `giving`
permission through `has_group_permission()` (its leaders always do) or (when
stewards may manage) its steward; the org admin arm is gone from it, as from every
content policy.

The people layer's directory boundary
(`20261018000000_directory_visibility.sql`) adds three read-only helpers, and
`20261130000000_household_hidden_when_all_unlisted.sql` a fourth,
of the same shape — `SECURITY DEFINER`, `STABLE`, `set search_path = ''`,
caller resolved from `auth.uid()` only, EXECUTE revoked from `public` and
`anon` and granted to `authenticated`:

- `org_directory_visible()` — the caller's own `organizations` row has
  `directory_visibility = 'org'`. Reads only the tenant root, pinned by
  `id = app_current_org_id()`; zero arguments, so it is InitPlan-hoisted.
- `shares_group_with(_profile_id)` — the caller and the given profile share
  a `group_members` group in the caller's org.
- `shares_group_with_household(_family_id)` — the caller shares a group
  with any profile in the given household, in the caller's org.
- `unlisted_household_ids()` — the caller's org's households whose member and
  church admin profiles are all unlisted. Reads only `profiles`, pinned by
  `org_id = app_current_org_id()`; returns household ids only.

Every `group_members` read in them carries `org_id =
public.app_current_org_id()`. `shares_group_with()` is called by the `profiles`
SELECT policy; `shares_group_with_household()` only by `household_visible()`,
the one statement of household visibility, which the `family_units` SELECT
policy and `family_directory_people()` both read; the policy passes
`unlisted_household_ids()` as an argument, `family_directory_people()` its one
household's own hidden test, and `families_directory_full` reads
`unlisted_household_ids()` too — see
"Directory visibility" in [`tenancy-model.md`](tenancy-model.md). None writes.

`handle_new_user()` (the auth signup trigger, `SECURITY DEFINER`) writes
the new `profiles` row and, for a non-pending profile, `group_members`:
when the org it already resolved from the approved access request has
exactly one group, the new profile is enrolled in it as a member. It writes
no other membership table — `profiles.org_id` is the only org membership.
The org comes from the same server-owned rows as before, never from the
caller, and every inserted column carries it.
`supabase/tests/directory_visibility_suite.sql` pins the one-group, the
several-groups and the family-invite (pending) cases.

## Group permissions — definer-function bypass surfaces

`20261216000000_group_permissions.sql` adds `group_member_permissions` and these
`SECURITY DEFINER` functions. Each is `stable` (the trigger aside), sets
`search_path = ''`, schema-qualifies everything, resolves the caller from
`auth.uid()` and the org from `app_current_org_id()`, takes no org parameter,
and is revoked from `public` and `anon`. `SECURITY DEFINER` bypasses RLS, so
**the org and membership checks in their bodies are the boundary, and no lint
sees them.**

- `has_group_permission(_group_id, _permission)` — true for a non-pending leader of
  the group (`is_group_leader()`) or a non-pending member holding the permission
  in a `group_member_permissions` row of the caller's org, or a non-pending
  person with a `team_members` seat on a team of that group that carries the
  permission in a `team_permissions` row of the caller's org (see "Team
  permissions" below). The only reader of those two tables that decides access:
  every policy, definer function and app check for a part of a leader's job
  asks it. Granted to `authenticated` and `service_role`.
- `is_prayer_team(_team_id)` — the team is some group's `prayer_team_id` in
  the caller's org.
- `is_prayer_team_member(_group_id, _team_id)` — `_team_id` is the group's
  current prayer team and the caller (non-pending) is on it. No leader,
  permission or church-admin arm: team membership is the only way to read a
  prayer-team request.
- `can_moderate_prayer_request(_request_id)` — the request is in the caller's
  org and group; then the `prayer` permission on a whole-group request, or the
  prayer team's lead (`is_prayer_team_member()` and `is_team_lead()`) on a
  prayer-team request. It answers true only on a request the caller can
  already read. `prayer_wall.can_moderate` carries it
  to the prayer routes, which write on the service key only for a row the
  request client returned.
- `can_change_team_members(_team_id, _row_is_lead)` — the `team_members`
  write policies' arm: on a team with any `team_permissions` row, a group
  leader only; on the group's prayer team, a group leader, or its lead
  for a non-lead row; on any other team, a church admin, the `teams` permission or
  the team's lead for a non-lead row.
- `group_members_keep_a_leader()` — `BEFORE UPDATE OR DELETE` trigger on
  `group_members`, revoked from every client role. Refuses (`GL001`) removing
  or demoting a group's last leader, church admins and definer paths included;
  it passes a cascade from deleting the group, the person or the church, whose
  parent row is already gone. Its org is the row's own `org_id`.

`my_group_permissions(_org_id)` is `SECURITY INVOKER`: the caller's own
`group_members` rows in `_org_id`, which must equal `app_current_org_id()`,
crossed with the eight permissions and kept where `has_group_permission()` is true.
Granted to `authenticated` only; it is how the app learns its permissions.

Giving and taking permissions is leader-only (`is_group_leader()` in the
`group_member_permissions` insert and delete policies), and the `members`
permission writes only `role = 'member'` rows of `group_members`, so no permission
lets its holder grant a permission or leadership. Pinned by
`supabase/tests/group_permissions_suite.sql` and
`supabase/tests/prayer_team_suite.sql`.

## Event hosts — definer-function bypass surfaces

`20261231100000_event_hosts.sql` adds `event_hosts`, an event's co-hosts, and
three `SECURITY DEFINER` functions. Each is `stable`, sets `search_path = ''`,
schema-qualifies everything, takes only an event id, resolves the org from
`app_current_org_id()` and requires the event's own `org_id` to equal it, writes
nothing, and is revoked from `public` and `anon` and granted to
`authenticated`. The first two resolve the caller from `auth.uid()` and decide on
the event's root row, `coalesce(series_id, id)`.

- `can_delete_event(_event_id)`: the `calendar` permission in the event's
  group, or the root's `created_by` while they are in the group. It decides
  deleting an event, cancelling one of its dates and changing its co-hosts.
- `can_manage_event(_event_id)`: everyone above, or a co-host in the root's
  `event_hosts` rows. It decides editing an event, saving one of its dates and
  writing its images, and every later host tool asks it.
- `event_is_root(_event_id)`: the event is not one date of a series. The
  `events` insert policy asks it because a policy on `events` that reads
  `events` recurses.

`events_identity_guard()` is a `BEFORE UPDATE` trigger on `events` that runs as
the caller. A row policy can't compare the new row with the old one, so the
trigger refuses (`42501`) a client without the `calendar` permission who changes
`created_by`, the group, the org or the series, and a co-host who changes how the
event repeats. Without it a co-host could name themselves the maker, or shorten
the series, and so delete dates. It lets through any role but
`authenticated`, which is how `delete_person()` and foreign-key actions clear
`created_by`.

`events_maker_shown_guard()` is a second trigger on `events`, `BEFORE INSERT` and
`BEFORE UPDATE`, that also runs as the caller. It refuses (`42501`) an
`authenticated` client that sets `show_maker_as_host` on an event it did not
make, or on the row of one date, and it puts the setting back to on whenever
`created_by` changes, for every role. The setting changes what "Hosted by"
shows and no access: `can_manage_event()` and `can_delete_event()` don't read it.

Pinned by `supabase/tests/event_hosts_suite.sql`.

## Getting there — definer-function bypass surfaces

`20270101090000_event_getting_there.sql` adds `parking`, `entrance`,
`accessibility` and `contact_profile_id` to `events`, on an event's root row
only, and the functions below. Each sets `search_path = ''` and
schema-qualifies everything. None takes an org id: the org comes from
`app_current_org_id()` or from the row a trigger fired on, and every other row
must carry it.

- `event_contact_is_host(_event_id, _profile_id)`: `SECURITY DEFINER`, `stable`,
  writes nothing. The profile is a host of the event, by `event_chat_host()`,
  and is not pending. Revoked from `public`, `anon` and `authenticated`; only
  the functions here call it.
- `events_contact_must_host()`: a `SECURITY DEFINER` trigger on `events`,
  after insert and after update of `contact_profile_id`. It refuses (`23514`) a
  contact who is not a host of that event, so no client names a person outside
  the event's hosts. It writes nothing.
- `event_contact_follow_hosts()`: a `SECURITY DEFINER` trigger, and the one
  function here that writes `events`. It fires on `event_hosts`,
  `group_members`, `group_member_permissions`, `team_permissions`,
  `team_members`, `profiles` (a role set to pending) and `events` (a change of
  `created_by` or the group). It sets `contact_profile_id` to null on the
  events, in the changed row's org and group, whose contact is no longer a
  host. It clears and never sets, so it can't name anyone.
- `event_host_choices(_group_id, _event_id default null)`: `SECURITY DEFINER`,
  `stable`, writes nothing. The people a form offers as the contact: ids and
  names, never a phone number or an address. The caller must be able to add
  events to the group, or edit the event (`can_manage_event()`); anyone else
  gets no rows. It names a host who hides their details from the directory, as
  **Hosted by** does. Granted to `authenticated`.
- `event_contact_reader(_event_id, _occurrence_date)`: `SECURITY DEFINER`,
  `stable`, writes nothing. It returns the contact's profile id only when the
  caller may read the number: an active member of the org, the date is on and
  not cancelled, today in the org's time zone is a day the date runs on, and
  the caller answered Going with a spot or Maybe, or, when the event asks for
  no RSVPs, is in the event's group. Otherwise null. Granted to
  `authenticated`.
- `event_contact_phone(_event_id, _occurrence_date)`: `SECURITY INVOKER`. It
  reads `mobile_number` from `profiles_directory` for the id
  `event_contact_reader()` returns, so the caller's own directory rules still
  apply: a contact the caller can't see there gives null. It is the only way a
  client reads the number through an event. Granted to `authenticated`.

`member_without_account_link_confirm(text, uuid)` is replaced with one more
statement: an event in the request's org whose contact was the member without an
account gets the account as its contact where the account is a host of that
event, and no contact otherwise. The org is still the request row's.

`delete_person()` needs no change: the foreign key
`(contact_profile_id, org_id)` sets `contact_profile_id` to null.

Pinned by `supabase/tests/event_getting_there_suite.sql`.

## Event attendee list — definer-function bypass surfaces

`20261231120000_event_attendee_list.sql` adds three `SECURITY DEFINER` reads for the
event page. All are `stable`, set `search_path = ''`, write nothing, require
the event's own `org_id` to equal `app_request_org_id()` and the caller to be a
non-pending member of its group (`is_group_member()`), return no row to anyone
else, and are revoked from `public` and `anon` and granted to `authenticated`.

- `event_reply_counts(_event_id, _date)`: how many people answered Going and
  Maybe to one date. A member needs it when `events.show_attendee_list` is off,
  since the `rsvps` policy then keeps those rows from them. It never says how
  many answered Can't go.
- `event_group_people(_event_id)`: `id`, the name parts and `avatar_url` of the
  group's non-pending members, `profiles.is_unlisted` ones included. Who they
  are comes from `named_group_members()`, the rule it shares with
  [`hidden_group_people()`](#hidden-people-in-their-groups--definer-function-bypass-surfaces).
  `family_id` is null for a hidden person, so nothing ties them to a
  household or says they are hidden. It says nothing about who answered; the
  `rsvps` policy decides that. Someone who left the group or became pending is
  not in it.
- `event_attendee_counts(_event_id, _occurrence_date)`: the others coming and
  childcare of each household Going to one date, for a caller who
  `can_manage_event()`, a narrower check than the other two. A household's set
  comes under its `family_id` while someone of it who is not hidden has a row
  in the caller's list. When everyone with a row is hidden it comes under one
  hidden person's `profile_id` with a null `family_id`, so it says nothing
  about whose household they are in. It is a host's only read of another
  household's counts: the `event_answer_counts` policy withholds the rows, since
  each one names its household. It works out the childcare number itself,
  because a host cannot read whether a hidden person is a child.

Pinned by `supabase/tests/event_attendee_list_suite.sql`.

## Hidden people in their groups — definer-function bypass surfaces

`20261231150000_hidden_people_in_groups.sql` releases the name and photo of a
person hidden from the directory (`profiles.is_unlisted`) to the people who share
a group with them. The `profiles` policy returns whole rows, so it stays closed
to them. All three functions are `stable`, set `search_path = ''`, write
nothing, and take the org and the caller from `app_request_org_id()` and
`auth.uid()`, never from a parameter.

- `named_group_members(_profile_id, _group_id)`: **the one rule.** The pairs of
  group and person for the groups the caller is in, in their own org, when
  neither the caller nor the other person is pending. Its arguments only narrow
  the result. EXECUTE: no client role; the definer functions below,
  `event_group_people()` and `content_report()` call it.
- `hidden_group_people()`: for each hidden person in those pairs, `id`, the name
  parts, `avatar_url`, `has_login` and the ids of the groups the two share, the
  caller included when hidden. It names no other group, and returns no
  household, gender, title, role or contact detail. `has_login` is there because
  the menu on their page depends on it. EXECUTE: `authenticated` only.
- `prayer_request_hidden_author(_request_id)`: the author of a request posted by
  name, when they are hidden, the rule names them to the caller, and
  `prayer_request_admits_reader()` lets the caller read the request; NULL
  otherwise, and always for an anonymous request. `prayer_wall` calls it for
  `hidden_author_id`. EXECUTE: `authenticated` only; revoked from `service_role`
  like `prayer_request_visible_author()`.

Pinned by `supabase/tests/hidden_group_people_suite.sql` and
`supabase/tests/prayer_anonymity_suite.sql`.

## Member since and Joined two42 — definer-function bypass surfaces

`20270101080000_member_since.sql` adds two tables no client role can read or
write: `group_member_since`, when a person started coming to one group, and
`account_dates`, when a profile and its account were made. Both carry the
restrictive `org isolation` policy and have every privilege revoked from `anon`
and `authenticated`, so the functions below are the whole boundary. All set
`search_path = ''`; none takes an org from a parameter.

Triggers, each writing in the `org_id` of the row that fired it:

| Function | Fires on | Writes |
|---|---|---|
| `profiles_start_account_dates()` | insert on `profiles` | the profile's `account_dates` row, with an account day only when the person can sign in |
| `profiles_account_made()` | `profiles.has_login` turning true | `account_dates.account_created_at`, so a member without an account who gets one never shows the day a leader added them |
| `group_members_fill_member_since()` | insert on `group_members`, and an update of its `group_id`, `profile_id` or `org_id` | a `filled` `group_member_since` row with the church's calendar day; on a moved membership it deletes the old row first. Skipped while the transaction-local setting `app.member_since_copy` is on |

Functions a member calls, with the caller from `auth.uid()` and the org from
`app_request_org_id()`. EXECUTE: `authenticated` only.

- `group_member_dates(_group_id)`: no rows unless `is_group_member(_group_id)`,
  so none for a pending caller or a church admin outside the group. One row for
  each member of that group who is not pending and not hidden from the
  directory. How the date came about, who set or cleared it last and the month
  and year of the account are null unless `is_group_leader(_group_id)`; the
  account's date is cut to month and year in the church's time zone.
- `own_member_since()`: the caller's own date in each of their groups, hidden
  from the directory or not; nothing for a pending caller.
- `member_since_save(_group_id, _profile_id, _year, _month, _day)`: the one
  write. Allowed when the target is the caller and they are a member of the
  group, or when the caller leads the group and the target is in it and not
  hidden. There is no church admin, permission or household arm. The membership
  is looked up by group, person and the caller's org, so an id from another
  church finds nothing and is refused the same way (`42501`). It validates the
  date (`MS002`, `MS003`, `MS004`), writes nothing when the value is unchanged,
  and records `changed_by = auth.uid()`.

`member_without_account_link_confirm()` is replaced in the same migration: it
turns `app.member_since_copy` on around its copy of the member's
`group_members` rows and then copies their `group_member_since` rows onto the
account's new memberships, all filtered by the request row's `org_id`. A group
both were in keeps the account's own date.

`lib/account/export.ts` reads both tables on its service client, filtered by
`org_id` and the person (see its row under Lib helpers).

`profiles.created_at` is emptied by the same migration, because every policy
that returns a profile returned it. Nothing reads it now.

Pinned by `supabase/tests/member_since_suite.sql`, with a second church that
reads and writes nothing, and `e2e/member-since.spec.ts`.

## Team permissions — definer-function bypass surfaces

`20261228000000_team_permissions.sql` adds `team_permissions`: a permission a
leader gave a team of their group, held by everyone on the team while they are
on it. The table is org-owned (`org_id` defaults to `app_current_org_id()`,
restrictive isolation floor) and its foreign key to `teams` is composite on
`(team_id, group_id, org_id)`, so a row cannot name another church's team or a
group the team is not in, and `teams.group_id` cannot change while a row points
at it. Group members and church admins of the org read it; inserting and
deleting ask `is_group_leader(group_id)`, the insert also `granted_by =
auth.uid()`; `anon` holds nothing and `authenticated` holds no UPDATE.

It rewrites no policy. It replaces two `SECURITY DEFINER` helpers from "Group
permissions" above, keeping their signatures, `search_path = ''` and grants,
and adds one trigger function:

- `has_group_permission()` gains the team arm: `team_permissions` joined to
  the caller's own `team_members` seat and non-pending profile, filtered on
  `group_id`, the permission and `org_id = app_current_org_id()`. Caller and
  org still come from `auth.uid()` alone. A seat requires membership of the
  team's group (`team_members_require_group_membership`) and leaving the group
  removes it, so the arm has no separate `group_members` join. Purely
  additive: no arm takes a permission away.
- `can_change_team_members()` checks first whether the team, in the caller's
  org, has any `team_permissions` row; if so only `is_group_leader()` of its
  group passes. No `teams` permission, team lead or church admin arm, since a
  seat on such a team hands out its permissions. Every `team_members` write
  policy and the serving definer paths ask this function, so the rule holds on
  each of them.
  It is `VOLATILE` so it reads what is committed when it runs: a seat insert
  takes the team's advisory lock shared in
  `team_member_requires_group_membership()`, before the insert policy runs,
  and giving a team a permission takes it exclusively
  (`team_permissions_hold_team()`, `BEFORE INSERT` on `team_permissions`,
  revoked from every client role, touches no table). A seat written beside a
  team's first permission therefore either commits before the permission is
  given or is judged against it; without the lock a Manage teams seat could
  pass the no-permissions rule and land on a team that carries them.
- `teams_permission_team_guard()` — `BEFORE DELETE` trigger on `teams`,
  revoked from every client role. The `teams` delete policy lets the `teams`
  permission delete a team; this refuses (`TP001`) deleting one that carries
  permissions unless the caller leads its group or is a church admin.
  **Tenant anchor: the deleted row's own `org_id`**, which must equal the
  caller's `app_current_org_id()`. It passes the service role (`auth.uid()`
  null) and a cascade from deleting the group or the church, whose parent row
  is already gone. Its name sorts before `teams_role_change`, so a refused
  delete records nothing.

So the `teams` permission cannot give a team permissions, seat anyone
(its holder included) on a team that carries them, remove such a team, or move
it to another group. Pinned by `supabase/tests/team_permissions_suite.sql`:
cross-org isolation, inherited permissions and losing them, each refused
back-door write by row count or SQLSTATE, and the rows recorded.

## Role-change record — definer-function bypass surfaces

`20261226000000_invite_control_and_role_changes.sql` adds `role_changes`: one
row each time someone becomes or stops being a group leader, gains or loses a
permission, or joins or leaves a group's prayer team, with who did it
(`actor_id`) and when. The table carries the restrictive isolation floor and
one permissive policy, SELECT for church admins of the org; `anon` holds
nothing on it and `authenticated` holds SELECT alone, so no client writes it.

Its only writers are six `SECURITY DEFINER` trigger functions, each with
`search_path = ''`, schema-qualified, taking no argument and revoked from
`public`, `anon` and `authenticated`. They sit on the tables that hold the
grants, so the app, the service key, definer functions and cascades all pass
through them. **Tenant anchor: the changed row's own `org_id`**, never a
parameter or the caller; the group of a team comes from the `teams` row of
that org.

- `role_change_on_group_member()` — `AFTER INSERT OR UPDATE OR DELETE` on
  `group_members`: a row arriving at, or leaving, `role = 'leader'`.
- `role_change_on_permission()` — the same on `group_member_permissions`,
  including the permissions a member loses by leaving the group. An update
  that changes only `granted_by` (the giver's account being deleted) is not a
  change.
- `role_change_on_team_member()` — on `team_members`: for a team its
  group's `group_settings.prayer_team_id` names, and (replaced in
  `20261228000000_team_permissions.sql`) for a team that carries permissions,
  `team_joined` or `team_left`.
- `role_change_on_team_permission()` — three `AFTER … FOR EACH STATEMENT`
  triggers on `team_permissions` (insert, delete, update, each with its
  transition table): one `team_permission_added` or `team_permission_removed`
  row per permission, with no person, and, when the statement gives the team
  its first permission or takes its last, `team_joined` or `team_left` for
  each current member. Statement-level because first and last can only be
  told once every row of the statement is in place. An update that changes
  only `granted_by` is not a change. Members are read within the changed
  rows' org and team.
- `role_change_on_prayer_team_setting()` — `AFTER INSERT OR UPDATE OF
  prayer_team_id` on `group_settings`: naming, switching or turning off the
  prayer team records each person whose place changed, since that changes who
  reads its requests without touching `team_members`.
- `role_change_on_team_delete()` — `BEFORE DELETE` on `teams`: deleting the
  prayer team records its members leaving before the cascades run, so each
  person gets one row whichever cascade fires first. Replaced in
  `20261228000000_team_permissions.sql` to do the same for a team that carries
  permissions: `team_left` for each member and `team_permission_removed` for
  each permission; the cascade triggers that follow find no team and record
  nothing.

`20261228000000_team_permissions.sql` widens the table for the team rows:
`team_id` (composite to `teams`, `on delete set null (team_id)`), `team_name`
(kept so a row still reads after the team is deleted), a nullable `profile_id`
(null exactly for `team_permission_added` and `team_permission_removed`), and
checks tying `permission`, `profile_id` and `team_name` to the change.

The `team_members`, `team_permissions`, `group_settings` and `teams` triggers first take a
transaction-scoped advisory lock keyed on the group. A seat and a prayer team
setting written in two open transactions cannot see each other, so without it
each would record nothing, and a team deleted beside either would record a
departure twice; with it the later one waits and reads the earlier one's
write. Each takes the lock while holding the rows it changes, and the `teams`
trigger locks the team's seats, the group's settings row and the team's
`team_permissions` rows before it, so all of them take row locks first and the
group lock last. A seat written beside a team's first permission is recorded
by whichever of the two comes second. A transaction that changes a seat and
then the setting of the same group (deleting the group does) can still
deadlock with a concurrent setting write; Postgres ends one of the two with
`40P01` and the record stays correct.

They write through `role_change_record(_org_id, …)` and, for rows about a
team, `role_change_record_team(_org_id, …)`, which are `SECURITY
INVOKER` and executable by no client role: they run only inside those triggers,
with the org they hand them. `role_change_record_team()` reads the team's name
by `(_team_id, _org_id, _group_id)` and also skips a change whose team is
already gone. It skips a change whose church, group or person is
already deleted (a cascade is not a role change), and resolves the actor as
`auth.uid()` when that is a profile of the org, else the giver the changed row
itself names on insert (`added_by`, `granted_by`, `assigned_by`,
`updated_by`) when that is, else null. Someone signed in to another church is
never recorded. Rows about a person or a group are deleted with it; a deleted
actor is cleared (`on delete set null (actor_id)`).

Not recorded: church admin (`profiles.role`) and team lead
(`team_members.is_leader`) changes. `app/admin/settings/role-changes/` reads
the table on the request client under the policy above; no service client is
involved. Pinned by `supabase/tests/role_changes_suite.sql` and, for the team
rows, `supabase/tests/team_permissions_suite.sql`.

## Group creation RPCs — a definer-function bypass surface

Self-serve group creation (`20261025000000_group_creation.sql`) writes a
group, its leader's `group_members` row and its one `event_calendars` row
through a `SECURITY DEFINER` pair over a shared core, because the browser
has no transaction across three PostgREST statements and a failure between
them would leave a leaderless group nobody can reach:

- `group_create(_name, _description, _leader_id)` — the member- and
  admin-facing entry point. Tenant anchor: the caller's own `profiles` row
  (`auth.uid()`, not pending) resolves the org **and** the role; no
  parameter names an org. A non-admin may lead the group only themselves
  (`GC005`) and only while the org's `group_creation_policy` is `'open'`
  (`GC001`); an org admin may name any approved member of their org.
  EXECUTE: `authenticated` only.
- `group_request_approve(_request_id)` — turns a pending `group_requests`
  row into a group led by its requester. Tenant anchor: the caller's own
  `profiles` row, which must be an org admin (`GC005`); the request is
  selected by id **and** that org with `for update`, so a foreign id and a
  missing one are the same `GC004`. EXECUTE: `authenticated` only.
- `group_create_for(_org, _name, _description, _leader, _created_by)` — the
  plain plpgsql core (not `SECURITY DEFINER`; it inherits the callers'
  bypass). Asserts the leader is an approved member of `_org` (`GC003`)
  before writing, and every inserted row carries `_org`. EXECUTE revoked
  from `public`, `anon`, `authenticated` **and** `service_role`: it is
  reachable only through the two entry points.
- `org_group_creation_policy()` — the zero-argument reader the
  `group_requests` INSERT policy uses; the caller's own org row only.
  EXECUTE: `authenticated`.

`SECURITY DEFINER` bypasses RLS, so **the org resolution and the
assertions in the function bodies are the tenant boundary; no lint sees
them.** `schema_tenancy_lint.sql` check 4 only proves the bodies mention
`org_id`. The browser-side `.rpc()` calls (`CreateGroupDialog`,
`PendingGroupRequests`) run on the cookie-bound client and are not
service-rooted, so the guard has nothing to check there; the grant matrix,
every mode, the approve path and the cross-org floor are pinned by
`supabase/tests/group_creation_suite.sql`. Decline is a plain UPDATE under
the `group_requests` policies, zero-row-checked in the UI. No service-role
client is involved anywhere in the feature.

## Group discovery and joining RPCs — a definer-function bypass surface

Group discovery (`20261026000000_group_discovery.sql`) lets a member find a
group they are not in and join it or ask to, which the `groups` SELECT
policy (members and admins only) cannot express without widening every
`groups` read in the app. The reads and writes go through four
`SECURITY DEFINER` entry points over an un-granted core instead; the
`groups` policy is unchanged.

- `discoverable_groups()` — the one list behind Find a group and
  Directory › Groups. Tenant anchor: the caller's own `profiles` row
  (`auth.uid()`, not pending), no parameter. Returns the caller's own
  groups always, other non-private groups while `organizations.group_discovery`
  is on, and private groups additionally for an org admin, each with its
  oldest calendar's color; every join and the color lookup carry the
  group's `org_id`. Read-only. EXECUTE:
  `authenticated` only.
- `join_group(_group_id)` — the member-facing gate. Tenant anchor: the
  caller's own `profiles` row; the group is looked up by id **and** that
  org, the org switch must be on and the group not private (`GJ001` for a
  missing id, a foreign group, a private group and a switched-off org
  alike, so the response confirms nothing). Delegates to the core.
  EXECUTE: `authenticated` only.
- `join_group_apply(_group_id, _actor_id)` — the plain plpgsql core (not
  `SECURITY DEFINER`; it inherits the caller's bypass). Org from the
  `groups` row; asserts `_actor_id` is an approved member of that org
  (`GJ002`) and not already in the group (`GJ003`); under `open` inserts
  the `group_members` row and resolves any stale pending request with
  `reviewed_by = null`, under `approval` inserts the pending
  `group_join_requests` row. Every inserted row carries the group's
  `org_id`. EXECUTE revoked from `public`, `anon`, `authenticated` **and**
  `service_role`: reachable only through `join_group()` today. An
  invite-link wrapper that has validated its token may call it later and
  needs no further grant; if that wrapper runs on the service client it
  grants `service_role` EXECUTE on the core in its own migration.
- `pending_group_join_requests(_group_id)` — the group's review list.
  Tenant anchor: the caller's own `profiles` row; rows only when the caller
  holds the group's `members` permission (`has_group_permission()`, which every
  leader does) or is an org admin (`is_admin()`), else empty. Returns id, created_at, first_name, last_name, preferred_name,
  email (NULL when the requester set `hide_email`) and suffix for pending
  requests only, leaving out one filed through an invite link since revoked;
  the current body is in `20261231050000_invite_link_approval.sql`.
  Read-only. EXECUTE: `authenticated` only.
- `review_group_join_request(_request_id, _approve)` — approve or decline.
  Tenant anchor: the caller's own `profiles` row; the request is selected
  by id **and** that org with `for update`, and the caller must hold its
  group's `members` permission or be an org admin, so a foreign, missing, decided or
  not-permitted id is the same `GJ004`. A request naming an invite link
  (`group_invite_id`) that is since revoked is `GJ004` too, approve or
  decline, as for `review_group_access_request()`. Approve asserts the
  requester is still an approved member (`GJ002`), inserts the membership
  and stamps the row in one transaction. Current body in
  `20261231050000_invite_link_approval.sql`. EXECUTE: `authenticated` only.

`group_join_requests` carries the restrictive isolation floor, one SELECT
policy (the requester, holders of the group's `members` permission — its leaders
always — and org admins) and **no client
write grant** — table-level INSERT, UPDATE and DELETE are revoked from
`anon` and `authenticated`, so a direct write fails with `42501` instead
of matching zero rows; only the functions above write it. The org switch
and the two group flags are written by the cookie-bound client under the
existing `organizations` org-settings policy (column grants only; no new
policy) and the `groups` "Leaders and admins can update groups" policy,
zero-row-checked in the UI.

`SECURITY DEFINER` bypasses RLS, so **the org resolution and the
assertions in the function bodies are the tenant boundary; no lint sees
them.** `schema_tenancy_lint.sql` check 4 only proves the bodies mention
`org_id`. The browser-side `.rpc()` calls (`GroupJoinAction`,
`useDiscoverableGroups`, `JoinRequestsManager`) and the server-side
`getDiscoverableGroups()` run on the cookie-bound client and are not
service-rooted, so the guard has nothing to check there; the grant matrix,
the visibility rules, both join policies, who may review, the org switch
as a ceiling, every direct write path and the cross-org floor are pinned
by `supabase/tests/group_discovery_suite.sql`. No service-role client is
involved anywhere in the feature.

## Group invite RPCs — a definer-function bypass surface

Group invite links (`20261027000000_group_invites.sql`) let a holder of the
group's `members` permission (its leaders always) or an org admin mint a link
into one group that a stranger redeems before they have
any session, and that a signed-in member follows to join. Both redemptions
go through `SECURITY DEFINER` functions, so **the org resolution and the
assertions in their bodies are the tenant boundary; no lint sees them**.
`schema_tenancy_lint.sql` check 4 only proves the bodies mention `org_id`;
`supabase/tests/group_invites_suite.sql` pins the behaviour.

- `group_invite_redeem(_token, _name, _email, _signup_token, _token_expires_at)`
  — the new-person path. Tenant anchor: the `group_invites` row the token
  selects, locked `for update`, never a parameter; a signed-in caller is
  refused (`GI006`). It refuses a dead link (`GI001`: unknown, revoked,
  expired, used up — one code), bad input (`GI002`), an address that
  already has an account anywhere or an approved request or unclaimed
  family invite in another org (`GI003`, existence checks only — a setup
  link could never work for it), and an address an org admin denied in
  this org (`GI004`). That refusal only lasts as long as the denied row: the
  nightly cleanup deletes the row 90 days after `reviewed_at`, so a decline
  blocks group links for 90 days. It then reads the church's
  `organizations.invite_link_policy` by the invite's `org_id` and returns
  which way it went in `outcome`:
  - `join` (every church's default): it writes the approved `access_requests`
    row (`reviewed_by` = the link's creator, `group_id`, `group_invite_id`, the
    minted `signup_token`) and one `group_invite_uses` row, both carrying the
    invite's `org_id`, and returns `signup_sent`. The route mails the token.
  - `ask_admin`: it writes a **pending** `access_requests` row naming the
    `group_id` and `group_invite_id`, with no token and no reviewer, and a use
    row with outcome `requested`, and returns `requested`. `_signup_token` is
    never stored and the route mails nothing. A church admin approves the
    request in Admin › Requests (`/api/admin/approve`, on the request client
    under RLS), and `handle_new_user()` enrols the group at signup as it does
    for any approved request that names one. An address the church already
    approved keeps the group it was approved for and gets `signup_sent` with a
    fresh token; the link spends no use on it. The row returned names that
    group, not the link's, and no group when the approval names none: the
    route's email and reply name what the function returned. The exception is an approval
    whose link has since been revoked: signup refuses it, so the request goes
    back to `pending` on the link just used, with its token and reviewer
    cleared, and returns `requested`. So under `ask_admin` no link admits or
    moves anyone a church admin did not approve.

  Both settings give way to the link's own `requires_approval`
  (`20261231050000_invite_link_approval.sql`). Through a link with it on, the
  function writes the request as **`awaiting_leader`** naming the `group_id`
  and `group_invite_id`, with no token and no reviewer, plus a use row with
  outcome `requested`, and returns `awaiting_leader`; the route mails nothing.
  The church admin queue and `/api/admin/approve` read `status = 'pending'`
  only, so no church admin is asked and no admin approval can skip the leader.
  An address already approved keeps its group and gets `signup_sent`; one this
  link's leaders already approved and a church admin has yet to stays
  `pending` and gets `requested`.

  A repeat submission by the same lower-cased address updates the same request
  without a second use, so a lost email never burns a one-use link. The
  branch is inside the function, not the route, so no caller of the service
  key can skip it. EXECUTE: `service_role` only — the route holds the token
  it mailed; the browser never sees it. Pinned by
  `supabase/tests/invite_link_policy_suite.sql`.
- `group_invite_join(_token)` — the member path. Tenant anchor: the
  caller's own `profiles` row (`GI006` when none or pending); the invite
  row, locked `for update`, must carry that org (`GI001` for a foreign,
  missing, revoked, expired or used-up link alike). Already a member ⇒
  `already_member` and no use row. A private group admits at once (the
  link is the approval; `added_by` = the link's creator); otherwise it
  delegates to the un-granted `join_group_apply()` core, which applies the
  group's `join_policy` — `joined` or `requested`. One use row per person
  per link. Through a link with `requires_approval` on, it admits nobody,
  private group or not: it files a pending `group_join_requests` row naming
  the link (`group_invite_id`, composite FK into `group_invites`) and returns
  `requested`, for `review_group_join_request()` to decide. EXECUTE:
  `authenticated` only — revoked from `service_role`, because the caller's own
  session is the anchor and a service caller has none.
- `pending_group_access_requests(_group_id)` — the group's Requests list of
  people new to two42 waiting on a link that asks first. Tenant anchor: the
  caller's own `profiles` row; rows only for an org admin or a holder of the
  group's `members` permission, and only while the link is not revoked.
  Returns the name and address the person typed. EXECUTE: `authenticated`.
- `review_group_access_request(_group_id, _request_id, _approve)`
  — a leader or member manager decides one of those requests. Tenant anchor:
  the caller's own `profiles` row; the `access_requests` row is selected by id
  AND that org AND `_group_id` (the group whose page asked),
  `status = 'awaiting_leader'`, `for update`, and the caller's permission is
  checked in **the row's own** `group_id`. Missing, another org's or another
  group's, decided, on a revoked link, or not permitted is one code
  (`GJ004`). Decline writes `leader_declined` (never `denied`, which would
  refuse the address church-wide). Approve under `join` writes `approved` with
  `group_approved_by/at` and a 7-day `token_expires_at` but **no**
  `signup_token` (a caller who chose the token could finish the person's
  account setup; the route stores one it minted on the service client), refusing an address that can
  no longer sign up (`GI003`); under `ask_admin` it writes `pending` with
  `group_approved_by/at` and no token, so the request moves to the church
  admin queue naming the group. Every write checks `row_count = 1`. `search_path
  = ''`; EXECUTE: `authenticated` only (revoked from `public`, `anon`,
  `service_role`). Called by `app/api/groups/[groupId]/requests/[requestId]/route.ts`
  on the request client.
- `handle_new_user()` — when the approved request that admits a signup
  names a `group_id`, the trigger enrols that group (its composite FK pins
  it to the signup's org) and stamps `profile_id` on the use row, ahead of
  the one-group fallback.

`group_invites` carries the restrictive isolation floor and four permissive
policies for holders of the group's `members` permission (its leaders always) and
org admins — SELECT, INSERT
(`created_by` must be the caller, `revoked_at` null), and two UPDATEs confined by
column grant to `revoked_at` and `requires_approval`: one revokes, one changes
the setting on a live link. Because permissive UPDATE policies are checked
independently for the old and new row, the `group_invites_revoke_is_final`
trigger refuses clearing `revoked_at` or changing a revoked link's setting.
No DELETE policy and no DELETE privilege, so a link stays as the audit trail
until the nightly `clean-up-expired-data` job deletes it and its uses, 90 days
after it is revoked or expires. `anon` holds no privilege on either table.
`group_invite_uses` has one SELECT policy (the same readers) and no client write grant at all; only the
functions above and the trigger write it.

The app-side call sites: `app/api/join/[token]/route.ts` calls
`group_invite_redeem` on the service client under a marker (the function
resolves the org from the token; there is no `org_id` to pass) and scopes
its one rollback write on `(id, org_id)`; `app/join/[token]/JoinGroupButton.tsx`
calls `group_invite_join` on the browser client, which is not service-rooted;
`app/g/[groupId]/settings/invites/InviteLinksManager.tsx` reads and inserts
`group_invites` on the browser client under the policies above, and revokes
through `app/api/group-invites/[inviteId]/revoke/route.ts`, which revokes on
the request client and then expires the setup links issued from that invite.
`verify-token` and `setup-account` also refuse a setup link whose invite is
revoked, so a revoke that skips the route still stops its links.
`handle_new_user()` ignores an approval issued from a revoked link and takes a
share lock on the person's invite links, so a revoke either lands before the
account or waits for an account already being created. A revoke that lands
first refuses the account only when nothing else admits the person: an
approved request or a pending household invite for the same email in the same
org still does, and then the setup finishes without enrolling them in the
revoked link's group. `setup-account` names its org in
`app_metadata.org_id`, and the trigger refuses the signup when that org is not
among the person's approvals, so a revoke cannot move the account into another
org that approved the same email.

## Email quota RPC — no longer called

The per-org daily send cap (`org_email_usage` + `org_email_limits`, enforced
by `email_quota_consume()` in `20260825000000_org_email_send_caps.sql`) is no
longer used: the platform sends through one Resend account, and its plan's
quota is the only limit. An email over that quota waits in `queued_emails`
for the next reset (see `lib/email/queue.ts` below). Nothing in the app or the
edge functions calls the RPC or reads either table. The tables and function
stay in the schema, with their `service_role`-only grants and
`supabase/tests/org_email_quota_suite.sql`, until a migration drops them.

## Email domain claim RPC — a definer-function bypass surface

The platform-wide cap on claimed custom sending domains (`ORG_EMAIL_DOMAIN_CAP`,
`lib/email/domainCap.ts`) is enforced by a `SECURITY DEFINER` function
(`20260908000001_email_domain_claim_rpc.sql`), because a count-then-insert in
the route races across tenants: the unique-per-org index only serializes
claims from the *same* org, so two orgs claiming at once could each observe a
free slot and each create a Resend domain. The function takes a platform-wide
transaction-scoped advisory lock, re-checks `custom_email_domain_enabled`,
counts every org's rows, and inserts — one transaction.

- `org_email_domain_claim(_org_id, _domain, _cap)` — inserts the org's row and
  returns it, or raises `SD001` (unknown org), `SD002` (custom domains not
  enabled), `SD003` (cap reached), or `23505` (the org already holds a row).
  EXECUTE: `service_role` only, the `email_quota_consume` way: with no
  `anon`/`authenticated` grant, the only caller is `POST
  /api/admin/email-domain`, which passes the `orgId` from `requireOrgAdmin()`'s
  RLS-scoped profile.

**Guard coverage, stated precisely:** `scripts/check-service-role-org-scope.mjs`
checks the `.rpc("org_email_domain_claim", …)` call for its `_org_id`
argument, not for where that value came from. The compensating controls are
the `service_role`-only grant, the grant-matrix and behaviour assertions in
`supabase/tests/org_email_domains_suite.sql`, and the route's unit suite.

## Prayer author helper — a definer-function bypass surface

`prayer_requests.author_id` is unreadable to every client role
(`20261109000000_prayer_author_private.sql`). `prayer_wall` stays
`security_invoker`, so it runs with the caller's rights and reaches the author
only through one `SECURITY DEFINER` function:

- `prayer_request_visible_author(_request_id)` — returns the author only to
  the author themselves, or, on a by-name request the caller can read (a
  whole-group request, or a prayer-team request while they are on the team),
  to someone the `profiles` read policy lets see that person: a church admin,
  their household, or a member while the author is listed and either shares a
  group with them or the church's directory is open. Otherwise NULL. Anonymous means NULL for every
  other member, leader and church admin. EXECUTE: `authenticated` only; revoked
  from `public`, `anon` and `service_role`.

The parameter is only the row key. The org and group come from the
`prayer_requests` row, checked against `app_request_org_id()` and
`is_group_member(r.group_id)`; the profile is joined on the row's own `org_id`.
`SECURITY DEFINER` bypasses RLS, so **those checks and the by-name arm are the
boundary, and no lint sees them.** The by-name arm repeats the `profiles` read
policy: if that policy changes, change the arm with it, or an id can be returned
where the name is hidden, which links a person's requests to each other. The
grant matrix and each arm are pinned by
`supabase/tests/prayer_anonymity_suite.sql`.

A request in the hashed anonymous form (`20261127000000_prayer_request_encryption.sql`)
has no `author_id`, so the helper returns NULL for it to everyone, its author
included; the server recognises the author by the hash. See
[`prayer-encryption.md`](prayer-encryption.md).

No client role writes `prayer_requests`: the same migration revoked INSERT,
UPDATE and DELETE and dropped the write policies and the
`prayer_requests_author_sets_anonymity` trigger, because only server code
holding the keys can seal the text or hash an author. The plain trigger
`profiles_keep_id` still refuses a client's change to `profiles.id` before a
foreign key error can name `prayer_requests`. The service-role clients that
read or write `prayer_requests` are the two prayer request routes,
`lib/account/deletion.ts`, `lib/account/export.ts`, the retention job in
`supabase/functions/_shared/cleanup.ts`, and `scripts/encrypt-prayer-requests.mjs`.

`prayer_comments` (`20261129000000_prayer_comments.sql`) grants clients
SELECT only (`20261216000000_group_permissions.sql`), through a policy that
requires the request to be readable and keeps a private comment to its named
writer and named asker. Who may read a private comment under a hidden name, or
on an anonymous request, depends on hashes only server code holding the keys
can compute. The service-role clients that read or write it are the prayer
page (the read of those private comments only, on requests the request client
returned), the two prayer comment routes (writes only),
`lib/account/deletion.ts`, `lib/account/export.ts` and
`scripts/encrypt-prayer-requests.mjs`; the retention job reaches it only through
the request cascade. See [`prayer-encryption.md`](prayer-encryption.md).

## Hidden email helpers — definer-function bypass surfaces

A person's address has three read paths that do not need `SELECT` on
`profiles.email` (`20261118000000_hidden_email_read_paths.sql`): the owner's
`get_own_email()`, and three `SECURITY DEFINER` functions. Each resolves the
church from the signed-in person through `app_request_org_id()`, sets an empty
`search_path`, and is executable by `authenticated` only (revoked from
`public`, `anon` and `service_role`).

- `profile_directory_email(_profile_id)` — the address `profiles_directory`
  shows for one person. NULL when the person hides their email, for every
  caller including the owner and a church admin, and NULL wherever the
  `profiles` read policy hides the person from the caller. The view stays
  `security_invoker`, so the restrictive `org_id` policy and the read policy
  still decide which rows exist; only this one column comes from the function.
  The parameter is only the row key, and the function can be called with any
  id, so **its visibility arms repeat the `profiles` read policy and no lint
  sees them**: if that policy changes, change the arms with it, or an address
  is returned for a person whose row is hidden.
- `admin_member_emails()` — every profile id and address in the caller's
  church, hidden or not. Rows only when `is_admin()`; no rows for anyone else.
  It takes no parameter. Church admin Members, the member edit page, and the
  member import and export read addresses here on the request client, so none
  of them needs a service-role client.
- `serving_team_email_count(_team_id)` — how many people on a team its open
  dates can reach, each once: not pending, and either an address on file with
  announcements on, or an account with `notification_choices.push_serving`
  not off and a phone in `push_devices` that is not paused, the rule
  `app/api/serving/broadcast/route.ts` sends by. The name and signature are
  kept because installed app versions call it. The team row is read under the
  caller's org, every join is on that row's `org_id`, and the count is NULL
  unless the caller leads that team or holds its group's `teams` permission
  (every leader does). It returns a number and never an address, a phone or
  anyone's choice.

The grant matrix, each arm, the mirror of the read policy and the second-church
cases are pinned by `supabase/tests/hidden_email_suite.sql`, and all three are
called as a church admin of another church in
`supabase/tests/tenancy_leak_suite.sql`.

No function returns a household member's address: `get_profile_email()`,
which did, was dropped in `20261122000000_household_hidden_email.sql`. The same
migration added `profiles_email_by_owner_or_admin`, a plain (not definer)
`BEFORE UPDATE OF email` trigger on `profiles`. When the caller is `anon` or
`authenticated`, it refuses with `42501` any update that names `email` on
someone else's row unless `is_admin()`. It gates on `current_user`, which
PostgREST sets with `SET ROLE` and no request can change, so the service role
and the definer sign-in trigger `handle_auth_user_email_change` pass and no
session setting lets a client role through. It has no `WHEN` clause: it fires
on the column being named, so a right guess and a wrong guess are refused the
same. Execute is revoked from `public`, `anon` and `authenticated`, since a
trigger function is never called directly. `hidden_email_suite.sql` pins all
of it.

These functions are how the app reads an address. A direct read of
`profiles.email` is stopped by the column grant: `anon` and `authenticated`
hold `SELECT` on every other column of `profiles`, and not on `email`.

## Children in the directory — definer-function bypass surfaces

Three `SECURITY DEFINER` functions, first in
`supabase/migrations/20261112000000_children_directory.sql`; the current bodies
are in `20261125000000_household_and_deletion_rules.sql`, and
`family_directory_people()`'s in `20261208000000_profile_fields.sql`, which adds a
child's `graduation_year` to each person and changes nothing else. All three were
replaced in `20270101170000_household_join_relationship.sql`, which adds
`family_members.listed_as_adult` to the child rule and to what the directory
returns, and changes no gate. Each has
`search_path = ''`, and each is read or fired only as described here. Each
reads the child rule from `is_child_without_account()`, a pure `SECURITY INVOKER`
function that is not a bypass surface.

- `public.family_directory_people(_family_id)` is read-only over `family_members`.
  `families_directory_full` calls it, because other members have no direct read of
  that table. Its org comes from `app_current_org_id()`, never from a parameter, and
  it gates on `household_visible()`, the rule the `family_units` policy reads, so a direct call for a household the
  caller can't see, for another org or by a pending account returns `[]`. Execute is
  revoked from `public, anon, service_role` and granted to `authenticated` only: with
  no principal the service role could only read `[]`, which a caller would take for an
  empty household. No service-role client reads `families_directory_full`, which calls it.
- `public.family_invites_refuse_child()` is a BEFORE trigger on `family_invites`,
  read-only over `family_members`. It has to see a row the caller can't, or naming
  another household's person would pass. It reads the member by `(id, org_id)` from
  the invite row, whose composite FK already ties the two together. A service-role
  insert has no request org to read instead. It raises `HP003` when the member isn't in
  the invite's `family_id`, which nothing else checks and which `/api/auth/setup-account`
  relies on, then `HP002` on a child without an account. The read takes `FOR SHARE`, so
  an invite and a relabel to Child can't both commit: the later one waits for the
  earlier, then this read sees the relabel or the retiring trigger below sees the invite.
- `public.family_members_retire_child_invites()` is an AFTER UPDATE trigger on
  `family_members` that deletes that member's `family_invites` and the unused
  `access_requests` naming them. A primary can relabel someone but has no DELETE
  policy on invites, and `access_requests` has no client policy. Every delete is
  scoped to the updated row's `org_id`, and only runs for that row.

Execute on both trigger functions is revoked from `public, anon, authenticated`.

`family_members.listed_as_adult` marks a listing a church admin's invite wrote, whose
person is an adult even as Child, so the refusal and the retiring above leave it alone.
Only `sendMemberInvite()` sets it, on the service role. The
`family_members_keep_listed_as_adult` trigger, `SECURITY INVOKER`, raises `42501` when
`anon` or `authenticated` sets or clears it: a Primary or Spouse can write
`family_members`, and could otherwise invite any child and store a child's birth year.
`mark_invited_listings_as_adult()` marked earlier invites' listings once, in the
migration; no API role can execute it.
`supabase/tests/household_join_relationship_suite.sql` covers all of this.

## Usage count RPC — a definer-function bypass surface

Page views and error states are counted per church, per UTC day, per route
pattern in `usage_counts` (`20261126000000_usage_counts.sql`). No column
identifies a person. The browser writes through one `SECURITY DEFINER`
function, because a client role holds no write grant on the table:

- `usage_count_record(_pattern, _kind)` — adds one to today's count. The
  church is `app_request_org_id()`, the signed-in person's own, never a
  parameter; a caller with no church writes nothing. `_pattern` is stored
  only when it is one of `usage_page_patterns()`, the app's own route list
  (`PAGE_PATTERNS`, held equal by `lib/analytics/usagePatterns.test.ts`), so
  text from a browser is never stored. `search_path = ''`; EXECUTE:
  `authenticated` only.
- `usage_count_totals(_org_id, _days)` — `SECURITY INVOKER`. On the request
  client the restrictive floor plus the church-admin SELECT arm keep a church
  admin to their own church and give a member no rows; on the service client
  (`/platform/usage` and the organization page) the `_org_id` predicate is the
  bound.
  EXECUTE: `authenticated`, `service_role`.
- `usage_counts_prune(_org_id, _before, _limit)` — `SECURITY INVOKER`,
  `service_role` only; the nightly `clean-up-expired-data` job deletes counts
  older than 13 months through it, at most 500 per call.

The grant matrix, the refused inputs, the read boundaries, the prune and the
cascade with the church are pinned by `supabase/tests/usage_counts_suite.sql`.

## Own household RPC — a definer-function bypass surface

`public.create_own_household(_family_name)`
(`supabase/migrations/20261128000000_create_own_household.sql`, replaced in
`20261231130000_household_members_without_account.sql`) lets a member
with no household add one in profile setup. `family_units` has an admin-only
INSERT policy and the `family_units` read policy hides a household from a member
until their profile points at it, so the browser can neither insert the row nor
read its id back. The function inserts the household and sets the caller's
`profiles.family_id` to it and `relationship` to `primary` in one transaction,
and returns its id.

Tenant anchor: the caller's own `profiles` row (`auth.uid()`, read `for update`),
which resolves the org and the role; no parameter names an org, and the only
caller-supplied value is the household's name. It refuses a caller with no
profile or a role other than `member` or `admin` (`42501`), a blank name
(`22023`) and a caller already in a household (`HH001`), so it can create only
the caller's first household and only in their own org. Both writes carry that
org. `search_path = ''`; EXECUTE revoked from `public, anon` and granted to
`authenticated` only. The wizard calls it on the cookie-bound client, so the guard
has nothing to check there. The grant matrix, every refusal, the org taken from
the profile and the state left when the member later joins another household are
pinned by `supabase/tests/create_own_household_suite.sql`.

## Phone registration RPCs — definer-function bypass surfaces

`public.register_push_device(p_token, p_platform)` and
`public.unregister_push_device(p_token)`
(`supabase/migrations/20261218000000_push_devices.sql`) are how the phone app
records and forgets a phone's Expo push token on `push_devices`. Members have
no INSERT or DELETE grant on the table, only SELECT of their own rows and
UPDATE of the `event_reminders`, `announcements`, `messages` and `is_paused`
columns on them, so every other write goes through these two.

Tenant anchor: the caller's own `profiles` row (`auth.uid()`), which resolves
the org and the person; no parameter names either, and the only
caller-supplied values are the token and the platform, both checked by the
table (`23514`). A caller with no profile is refused (`42501`).
`register_push_device` upserts on the token, which is unique. A token the same
person registers again keeps every switch as it was, `messages` included, so
registering again never resets a preference. It also stores the caller's own
`session_id` from their access token, never one they pass. A token on file for someone else
is one phone that another person signed in on: it moves to the caller's person
and org, and its `messages` switch goes back on. A new or moved phone takes
`event_reminders` and `announcements` from the person's own
`notification_choices`, and registering clears `is_paused` (the current body is
in `20270101190000_messages_signed_out_phones.sql`).
`unregister_push_device`
deletes only a row carrying the caller's own `profile_id` and org.
`search_path = ''`; EXECUTE revoked from `public, anon` and granted to
`authenticated` only. Neither is called from the web app, so the guard has
nothing to check. The grants, the org and person taken from the profile, own
rows only, cross-church invisibility, the token move and anonymous refusal are
pinned by `supabase/tests/push_devices_suite.sql`.

## Supper club RPCs and policy helpers — definer-function bypass surfaces

`supabase/migrations/20261205000000_supper_club.sql` adds two callable
`SECURITY DEFINER` functions, three definer triggers and six definer policy
helpers. Each sets `search_path = ''`, schema-qualifies everything, and is
revoked from `public` and `anon`; none takes an org.

- `supper_party_create(_rotation_id, _profile_ids)` — signs up a party of one
  or two. The org is the rotation row's own, compared with
  `app_request_org_id()` (NULL fails closed, `SC001`). A member must be in the
  party; someone with the `supper_club` permission in the group may sign up anyone in it. Every person must be
  a non-pending `group_members` row of that group in that org, or `SC002`.
  The party and its people insert in one transaction; `(rotation_id,
  profile_id)` is unique, so a second party for a person is `23505`. Granted
  to `authenticated`.
- `supper_tables_publish(_rotation_id, _draft)` — publishes the rotation's stored draft.
  The org is the rotation row's own, compared with `app_request_org_id()`; the
  caller must hold the `supper_club` permission in the group. It reads the `supper_drafts` row, never a
  payload, and checks every party, table, date and host id in it against the
  rotation and org before writing (`SC002`). `_draft`, optional, is the draft
  the caller confirmed: it is compared with the stored row under that row's
  lock and never written, and a difference (or no stored row) raises `SC006`
  with nothing written; a call without it publishes the stored draft as
  before. A table may list no parties only when every supper it sits on has
  been held. A party moved off a table with a held supper has its seat marked
  left, not deleted, and loses only what it was to bring to that table's
  suppers still to come. Tables, seats and suppers are
  written in one transaction under locks on the rotation, its parties and the
  draft, so a sign-up, withdrawal or draft save waits for it or lands before
  its checks; the rotation's status update must touch exactly one row, and it returns the people whose tables or hosts changed, for the
  publish route's email. Granted to `authenticated`.
- Triggers: `supper_party_withdrawn()` (marks a withdrawn party's seats left
  and deletes its replies to suppers not yet held), `supper_party_drop_if_empty()`
  (deletes a party left with nobody) and `supper_moved_clear_replies()`
  (clears a moved supper's replies, which a host could not delete through row
  security). Each writes only rows of the triggering row's own `org_id` and
  party or supper, and is revoked from every client role.
- Policy helpers, zero-argument and `stable`, each filtered on
  `app_current_org_id()` and the caller's `auth.uid()`:
  `supper_my_party_ids()`, `supper_my_party_profile_ids()`,
  `supper_my_table_ids()`, `supper_tablemate_party_ids()`,
  `supper_address_party_ids()` and `supper_food_note_party_ids()`. They let
  the policies on parties, seats, suppers, addresses and food notes read each
  other without a policy cycle. Granted to `authenticated` only.
  `supabase/migrations/20261207000000_supper_address_attendance.sql` replaces
  `supper_address_party_ids()` in place, keeping its grants: it joins the
  caller's own active seat and requires `seated_at <= starts_at`, so a guest
  reads a host's address only for a supper the guest was seated in time for,
  the rule `supper_food_note_party_ids()` already applied.
- `supper_reply_lock(_supper_id)`
  (`supabase/migrations/20261220000000_supper_club_gaps.sql`) — takes
  `FOR SHARE` on a supper's rotation row and then on the supper row, held to
  the end of the caller's transaction, and returns whether the rotation is
  published and the supper has not started, read from the locked rows.
  `supper_replies_guard()` calls it first, so a reply lands before a move, a
  rotation end or a publish, or waits for it and is judged on the result. It
  is definer because a row lock is taken under the table's UPDATE policies,
  which a guest passes on neither `suppers` nor `supper_rotations`; the guard
  itself stays invoker, since it tells a client write from a cascade by
  `current_user`. The org is `app_request_org_id()` (NULL returns false), both
  rows are filtered on it, and a caller not seated at the supper's table
  (`supper_my_table_ids()`) locks nothing and gets false. It writes nothing
  and returns one boolean. The order is rotation, then supper, the order
  `supper_tables_publish()` takes them in. Granted to `authenticated` only.
  The same migration replaces `supper_party_members_guard()`,
  `suppers_guard()` and `supper_replies_guard()` in place; all three stay
  `SECURITY INVOKER` triggers.

The two private tables, `supper_party_addresses` and `supper_party_notes`,
have no church-admin arm: a church admin outside the group reads neither. All
of it is pinned by `supabase/tests/supper_club_suite.sql`, with a second
church, a member of another group, an unseated member of the same group and a
church admin in the fixture.

## Requests to join a team — definer-function bypass surfaces

`supabase/migrations/20270101140000_team_join_requests.sql`. A member asks to
join a team, and the people who can add to that team answer. No client role
writes `team_join_requests` or reads `team_join_notices`, so every write goes
through a function below. All are `set search_path = ''` and schema-qualified,
and no parameter names an org.

**`team_join_request_ask(_team_id)`**, **`team_join_request_cancel(_team_id, _asked_at)`**
and **`team_join_request_answer(_request_id, _approve)`** — EXECUTE:
`authenticated`. `SECURITY DEFINER`.

- **Org anchor:** `auth.uid()`'s own `profiles` row. The team, or the request,
  is read by id and that `org_id`, and every row written carries it.
- **Ask:** the caller is not pending and is a member of the team's group
  (`TJ001`, the same answer for a team of another church), is not on the team
  (`TJ003`), and the team takes requests (`TJ002`). A second ask leaves the
  first row and owes nothing more. It owes an `asked` notice to each of
  `team_request_approvers()` except the caller.
- **Cancel:** deletes only the caller's own pending row for the team; `TJ005`
  when none waits and the one made at `_asked_at` was answered. `_asked_at` only
  picks the answer the caller is given, never what is deleted.
- **Answer:** the caller is one of `team_request_approvers()` when they answer,
  so a change to the team applies to a request that already waits. A request
  that is gone, answered, another church's, not theirs to answer, or whose asker
  is pending is `TJ004`, one answer for all of them. Approving inserts the
  `team_members` row with `is_leader = false`; declining owes the asker a
  `declined` notice unless they declined it themselves.
- **Locks:** each takes the `teams` row, then the asker's `group_members` row,
  then the request, the order `team_member_requires_group_membership()` takes
  for a seat, so two answers leave one result and an ask cannot cross a seat
  being given.

**`team_requests_set(_team_id, _on)`** — EXECUTE: `authenticated`.
`SECURITY DEFINER`. Turns `teams.join_requests_open` on or off for a lead of the
team or a holder of the group's `teams` permission (`42501`). Org anchor: the
caller's own profile; the team is read by id and that `org_id`. It exists
because the update policy on `teams` admits no team lead.

**`teams_guard_join_requests()`** — trigger function, before insert or update of
`join_requests_open` on `teams`. `SECURITY DEFINER`. Refuses a signed-in caller
who is neither a lead of the team nor a holder of `teams` in its group, and a
row outside the caller's own org (`42501`): the table's update policy also
admits a church admin, who gets nothing here from that role. A caller with no
`auth.uid()` passes.

**`team_request_approvers(_team_id)`** — EXECUTE: `service_role` only.
`SECURITY DEFINER`, `STABLE`. The people who can answer for a team, none
pending. Org anchor: the `teams` row, with every joined row matched on its
`org_id`, so the send job can ask it with no caller.
**`can_answer_team_requests(_team_id)`** and
**`team_requests_readable(_team_id, _profile_id)`** — EXECUTE: `authenticated`.
`SECURITY DEFINER`, `STABLE`, read-only: whether `auth.uid()` is in that set for
a team of their own org, and for the read policy also that the asker is in the
caller's org and not pending.

**`sees_team_dates(_team_id)`** — EXECUTE: `authenticated`. `SECURITY DEFINER`,
`STABLE`, read-only. Called by the select policies on `serving_team_settings`
and `serving_signups`: the team is in the caller's org and the caller is on it
and not pending, or holds `teams` in its group.

**`serving_team_access(_group_id)`**, **`serving_menu_groups()`** and
**`team_join_requests_waiting(_group_id)`** — EXECUTE: `authenticated`.
`SECURITY DEFINER`, `STABLE`, read-only. Org anchor: `app_current_org_id()`,
matched on every row. The first gives a non-pending member of the group one row
for each of its teams: whether sign-ups are on, and whether the caller sees its
dates, can answer its requests, is on it, has a request that waits and can open
its page. It is how a client learns that sign-ups are on now that the settings
row is hidden from most of the group; it gives nothing else of that row. The
second gives the caller's groups whose menu shows Serving. The third gives the
waiting requests the caller can answer in a group, as ids and the date asked.

**`team_join_requests_on_seat()`** (after insert on `team_members`),
**`team_join_requests_left_group()`** (after a `group_members` row goes) and
**`team_join_requests_team_moved()`** (after `teams.group_id` changes) —
trigger functions, `SECURITY DEFINER` because no client writes
`team_join_requests`. Each matches every row on the changed row's own `org_id`.
The first approves the waiting request of the person seated and owes the
`approved` notice unless they seated themselves.

**`team_join_notices_claim(_org_id, _limit, _skip)`**,
**`team_join_notices_mark(_org_id, _ids, _state, _email_after)`** and
**`team_join_notices_prune(_org_id)`** — EXECUTE: `service_role` only,
`SECURITY INVOKER`. Org anchor: `_org_id`, matched on every row read and
written. The claim first deletes what should no longer go, by the same
approver rule, then hands over the team, its group, the asker's name and the
recipient's address and two choices.

Pinned by `supabase/tests/team_join_requests_suite.sql` and
`supabase/tests/serving_dates_visibility_suite.sql`, with a second church in
each fixture; the rendered consequence by `e2e/team-join-requests.spec.ts`.

## Family links — definer-function bypass surfaces

`supabase/migrations/20270101210000_family_links.sql`. Two people in different
households show as parent and child once one asks and the other accepts. No
client role reads or writes the four tables, so every read and write goes
through a function below. All are `set search_path = ''` and schema-qualified,
and no parameter of a function a client can call names an org. Their **org
anchor** is `auth.uid()`'s own `profiles` row, never a pending one, and every
row read or written carries that `org_id`.

**`family_link_ask(_person_id, _asked_is)`** — EXECUTE: `authenticated`.
`SECURITY DEFINER`. The person must be one the caller sees by name in the
directory. Anyone else, in another church, pending, unseen or made up, is one
answer (`FL001`). `FL002` to `FL005` say what the caller already knows: already
family, in their household, already asked, blocked by them. A request to someone
who declined or blocked the caller is stored as `held` and answers like any
other, so the caller can't learn of either.

**`family_link_accept(_request_id)`**, **`family_link_decline(_request_id)`**,
**`family_link_cancel(_request_id)`** and **`family_link_remove(_link_id)`** —
EXECUTE: `authenticated`. `SECURITY DEFINER`. Accept and decline are for the
person asked, or a church admin when that person has no account, on a request
that was shown; false for anything else. Cancel is for the asker, or a church
admin when the asker has no account. Remove is for either person or a church
admin. Cancel and remove say nothing when they found no row.

**`my_family()`**, **`visible_family_links()`**, **`family_link_search(_query)`**,
**`family_link_suggestions()`**, **`my_family_refusal(_person_id)`** and
**`family_links_export()`** — EXECUTE: `authenticated`. `SECURITY DEFINER`,
`STABLE`, read-only. The first and last give the caller's own rows, and a photo
or gender only where the caller may see it. None returns `reach`: a request the
caller made reads as waiting whatever became of it. The download says
`declined` only to the person who declined. `visible_family_links()` needs both
people seen in the directory in full.

**`admin_person_family(_profile_id)`**,
**`admin_family_link_add(_profile_id, _person_id, _asked_is)`**,
**`admin_family_link_search(_profile_id, _query)`**,
**`admin_family_requests_waiting()`** and **`admin_family_requests_count()`** —
EXECUTE: `authenticated`. `SECURITY DEFINER`. No row, or `42501` for the add,
unless the caller is a church admin. Requests show and adding works only for a
member without an account; two such members are linked at once.

**`setup_households(_last_name, _limit)`** and
**`family_link_ask_in_setup(_person_id, _asked_is, _last_name)`** — EXECUTE:
`authenticated`. `SECURITY INVOKER`: row security decides which households and
people the first names, and the second asks only someone the first names.

**`family_people_seen()`**, **`family_link_refusal()`**, **`family_link_make()`**,
**`family_link_request()`**, **`family_link_request_to_answer()`**,
**`family_rows()`** and **`family_links_move()`** — `SECURITY DEFINER`, EXECUTE:
no client role. Steps of the functions above and, for the last, of
`member_without_account_link_confirm()`, which moves a member's links to the
account they are joined to. Where one takes `_org`, the caller resolved it.
`family_link_lock()`, `family_link_refuse()` and `family_name_matches()` are
internal too, `SECURITY INVOKER`, and read no table.

**`family_link_notices_claim(_org_id, _limit, _skip)`**,
**`family_link_notices_mark(_org_id, _ids, _state, _email_after)`** and
**`family_link_notices_prune(_org_id)`** — EXECUTE: `service_role` only,
`SECURITY INVOKER`. Org anchor: `_org_id`, matched on every row read and
written. The claim first deletes what should no longer go, then hands over the
other person's name, what they say the recipient is, and the recipient's address
and two choices.

Pinned by `supabase/tests/family_links_suite.sql` and
`supabase/tests/family_links_visibility_suite.sql`, with a second church in the
fixture; the rendered consequence by `e2e/family-links.spec.ts`.

## Team page — definer-function bypass surfaces

`supabase/migrations/20270101160000_team_page.sql`. A team's About, links and
PDFs. No client role writes `team_pages` or `team_page_items`, so every change
goes through a function below. All are `set search_path = ''` and
schema-qualified.

**`can_read_team_page(_team_id)`** and **`can_edit_team_page(_team_id)`** —
EXECUTE: `authenticated`. `SECURITY DEFINER`, `STABLE`, read-only. Org anchor:
`app_current_org_id()`, matched on the `teams` row. The first is true for a
non-pending member of the team's current group. The second is true for the
team's lead and a holder of the group's `teams` permission (every leader), and
for nobody because they are a church admin. The two tables' SELECT policies ask
the first; every write asks the second.

**`team_about_save(_team_id, _about)`**, **`team_link_add(_team_id, _title, _url)`**,
**`team_item_rename(_item_id, _title)`**, **`team_items_reorder(_team_id, _ids)`** and
**`team_item_delete(_item_id)`** — EXECUTE: `authenticated`. `SECURITY DEFINER`.

- **Org anchor:** `auth.uid()`'s own `profiles` row. The team, or the item, is
  read by id and that `org_id`, and every row written carries it. No parameter
  names an org.
- **Refusals:** `TP001` for no such team or item and for no right to change it,
  the same answer for a team of another church; `TP002` for an 11th item; a
  check violation (`23514`) for text, a title or a link over its limit.
- **Two editors at once:** each write locks the `teams` row first
  (`team_page_lock()`, internal, granted to no client role), so the limit of 10
  holds.
- None changes an item's address, kind or id.

**`team_pdf_add(_org_id, _team_id, _item_id, _title)`** — EXECUTE:
`service_role` only, `SECURITY INVOKER`. Org anchor: `_org_id`, matched on every
row. Lists a PDF that is stored under the team's own key and is not queued for
removal, under the same lock and limit. Sent again for a PDF it already lists, it
changes only that item's title. Its one caller,
`POST /api/teams/[teamId]/files`, first reads the stored bytes and refuses a
file that is not a PDF, so no client can list an unchecked file.

**`can_read_team_file(_name)`** and **`can_add_team_file(_name)`** — EXECUTE:
`authenticated`. `SECURITY DEFINER`, `STABLE`, read-only: the SELECT and INSERT
policies of the `team-files` bucket. Both match every segment of the key. A file
is readable only while an item lists it, to whoever can read the page; an
upload is allowed to whoever can edit it.

**`team_file_queue_cleanup()`** (before delete on `team_page_items`) — trigger
function, `SECURITY DEFINER` because no client writes `storage_cleanup_pending`.
It writes the deleted row's own key and `org_id`, also when the item goes with
its team or group.

`serving_team_access()` and `serving_menu_groups()` ask `team_has_reading()`
(internal, granted to no client role) whether a team has something to read.

Pinned by `supabase/tests/team_page_suite.sql`, with a second church in the
fixture; the rendered consequence by `e2e/team-page.spec.ts`.

## Team note — a definer-function bypass surface

`serving_team_note(_team_id)` (`20270101070000_serving_supper_pushes.sql`) is
how a team's members read the note sent with the team's open dates.
`serving_broadcasts` is readable only by the people who can send one, so the
team's Serving page calls this on the request client, and so will the phone
app. It is `SECURITY DEFINER`, `STABLE`, `set search_path = ''`, takes only
the team id and writes nothing.

- **Org anchor:** the `teams` row, read with
  `t.org_id = app_request_org_id()`. Every other row is joined on that row's
  `org_id`: the settings, the send, the sender's profile and the church's
  time zone. No parameter names an org.
- **Who gets a row:** a member of the team whose profile is not pending, the
  team's lead (`is_team_lead()`), or a holder of the group's `teams`
  permission (`has_group_permission()`, every leader). Anyone else, including
  a member of the group who is not on the team and a church admin with none
  of those, gets no rows, the same answer as a team with no note.
- **What it returns:** the newest send that has a note: the note, when it was
  sent, and the sender's first, last and preferred name and suffix, all null
  once the sender's account is deleted. Nothing else of a send: not its
  recipient count, its subject or its dates, and never an address.
- **When:** only while the team's sign-ups are on, and through the last of
  the dates the note was sent with, in the church's time zone.

EXECUTE is revoked from `public` and `anon` and granted to `authenticated`.
Each arm, the second-church case and the date bound are pinned by
`supabase/tests/serving_team_note_suite.sql`; the rendered consequence by
`e2e/serving-team-note.spec.ts`.

## Supper reminder claim — service-key only, SECURITY INVOKER

`supper_reminder_claim(_org_id, _supper_id, _supper_date, _starts_at, _host_party_id)`
(`20261205000000_supper_club.sql`) is what the `send-supper-reminders` job
calls, once per supper due, before it tells anyone. It is a copy of
`event_reminder_claim()`: the supper's own `org_id` is compared with
`_org_id` and a mismatch raises `SC010` before any write; it starts the pass
for that supper and local date when there is none, fixing the recipients, and
then claims every unsent reminder atomically. **It is the recipient query of
an email that carries a home address**, so its body is the boundary: the
recipients are the people in parties with an active seat at that supper's
table, in a party that has not withdrawn, not pending, whom a notice may
reach — an email and `profiles.email_supper_club` on, or an account and
`notification_choices.push_supper_club` not off — with no Not going reply,
while the rotation is published and the group's Supper club is on — every
table it joins filtered on `_org_id`. Each row carries `email_on`, `push_on`
and `was_pushed` (an earlier firing set `pushed_at`), and the job mails only
a row with `email_on`; the push carries no address. It was dropped and made
again in `20270101070000_serving_supper_pushes.sql` because the return table
grew, with the same grant. A supper whose start or host differs from the `_starts_at` and
`_host_party_id` the job read claims nothing, so at claim time the email's
host and address describe the supper the recipients are seated at, and a
retried claim returns only recipients who still hold that active seat. The
lock that check takes ends when the claim commits: a move or rehost after it
does not reach a reminder already claimed. EXECUTE: `service_role` only. `supper_reminder_passes` and
`supper_reminder_sends` carry the restrictive isolation floor and no permissive
policy or client grant.

`supper_reminder_passes_prune(_org_id, _before, _limit)` (same migration) is
the nightly job's bounded delete for those passes, a copy of
`event_reminder_passes_prune()` on `supper_date`, with the same grant and the
same `_org_id` filter on every row it reads and deletes.

## Church records copy — service-key only, SECURITY INVOKER

`records_save_field_settings(_org_id, _settings, _updated_by)` and
`records_apply_copy(_org_id, _profile_id, _expected, _profile, _household, _grade, _values, _filled)`
(`20261209000000_church_records_copy.sql`) are how server code writes a
church's field settings and one linked person's copy from the church's
records. Both are `SECURITY INVOKER`, `set search_path = ''`, and executable by
`service_role` only, like `records_save_connection()`. Every statement in them
filters on `_org_id`: the settings, the sources they delete when a field is
turned off, and the person state they reset; and in `records_apply_copy()` the
profile it locks (`id = _profile_id and org_id = _org_id`, answering `gone`
for a profile of another church), the link it requires (`unlinked`
otherwise), the household and household member rows it writes, the other linked
people's anniversary sources it compares against (the same household, same
`_org_id`), and the sources and person state it upserts. A copy whose `_expected` values no longer
match the rows writes nothing and answers `stale`, so a member's edit that
landed after the refresh read is never overwritten. `records_save_field_settings()`
first locks that church's `records_refresh_state` row and answers `busy`,
saving nothing, while a refresh holds its claim. Callers pass an org from
`requireOrgAdmin()` (`lib/integrations/records/store.ts`,
`lib/integrations/records/refresh.ts`) or from the `forEachOrg()` iteration
(`refresh-church-records`). `records_field_settings`,
`records_field_values`, `records_person_state` and `records_refresh_state` all
carry the restrictive isolation floor; members hold only `select` on the
settings and on sources (their own; a household manager's, those of the people
in their household; everyone in a household, the anniversary's), and
`select`/`update (notice_seen_at)` on their own notice. `supabase/tests/church_records_copy_suite.sql` proves the
boundary.

`20261210000000_church_records_households.sql` replaces
`records_save_field_settings()` with the same signature, answers and grants;
it also accepts `address` and `phone_home` (member-changeable only) and, for a
field turned off, deletes that church's household sources
(`records_household_values where org_id = _org_id`) as well as its people's.

`20261213000000_church_records_value_sources.sql` replaces
`records_save_field_settings()`, `records_confirm_household()` and
`records_apply_copy()` with the same signatures, answers, `SECURITY INVOKER`
and grants. For a field turned
off, the settings save keeps that church's `cleared` sources and empties
their church value, still filtering every statement on `org_id = _org_id`; a
confirmation also resets the person state of the people it moved
(`org_id = _org_id and profile_id = any(…)`, the same ids it locks and
moves); and a copy is also held back from the household's anniversary while
another person in the same household (read `org_id = _org_id`) has cleared
it. `supabase/tests/church_records_value_sources_suite.sql` proves another
church's sources and person state are untouched.

`20261215000000_church_records_household_anniversary.sql` adds
`records_household_anniversary`, the household anniversary's source once per
household. It carries `org_id uuid not null default app_current_org_id()`,
the restrictive isolation floor, composite foreign keys to `family_units
(id, org_id)` and `records_connections (org_id, connection_id)`, and grants
`authenticated` only `select (org_id, family_id, state, church_value)` under a
policy shaped like `records_household_values`'s (the household's members and
church admins of that church; never `connection_id`). It replaces
`records_apply_copy()`, `records_save_field_settings()`, `records_save_mode()`
and `records_live_anniversary_households()` with the same signatures,
`SECURITY INVOKER` and grants. `records_apply_copy()` no longer answers
`held`: the copy planner leaves the anniversary out while the spouses' reads
differ, so the function answers `applied`, `stale`, `gone` or `unlinked`. It also reads the linked
spouses of the person's household (`records_person_links` joined to `profiles`
on `org_id = _org_id`, the household it locked, and `relationship in
('primary', 'spouse')`) to check the reads in `_expected -> 'anniversaries'`
against them, leaves the anniversary out of a copy of anyone else, and upserts the household's row
(`org_id = _org_id`, the household it locked, the connection of this person's
own link). The settings save and the mode switch delete or forget the
church's household anniversary sources with `org_id = _org_id`, as they do the
others. The migration also moves each per-person anniversary source to the
household that person is in, within its own church (`group by org_id`).
`records_live_anniversary_guard()` is a `BEFORE INSERT OR UPDATE` trigger on
the new table, `SECURITY INVOKER`, that reads only the written row's own
church's mode and refuses a `records` source or a church value in live mode,
as `records_live_value_guard()` does.
`records_anniversary_connection(_org_id, _family_id)` (`SECURITY INVOKER`,
`language sql stable`, executable by the service role only) answers the
connection of a linked spouse in that household, reading
`records_person_links` joined to `profiles` with `org_id = _org_id`; the
definer triggers and `records_live_hide()` call it with the org of their own
row or caller. `records_anniversary_unlinked()` is an `AFTER DELETE` trigger on
`records_person_links` and an `AFTER DELETE OR UPDATE OF family_id,
relationship` trigger on `profiles`, `SECURITY DEFINER` so a member's own
household edit can run it: it resolves the household from the old row
(the deleted link's profile in `old.org_id`, or the profile's `old.family_id`)
and, when no linked spouse is left there, deletes only that household's
`records` row with `org_id = old.org_id`. `set search_path = ''`, everything
schema-qualified, EXECUTE revoked from `public`, `anon` and `authenticated`.
`records_household_changed()` is an `AFTER UPDATE OF family_id` trigger on
`profiles`, fired only when the household differs, `SECURITY DEFINER` so a
church admin's or a member's own household change, and a household delete's
foreign-key action, can run it: it sets `copied_at` to null on the one
`records_person_state` row with `org_id = new.org_id and profile_id = new.id`,
the changed profile row's own org and id, and takes no parameter. `set
search_path = ''`, everything schema-qualified, EXECUTE revoked from `public`,
`anon` and `authenticated`. Pinned by
`supabase/tests/church_records_household_change_suite.sql`, which also shows
another church's rows unchanged.
`records_person_lock(_org_id, _profile_id)` (`SECURITY INVOKER`, service
role only) takes a transaction advisory lock on that org and person.
`records_person_link_lock()`, a `BEFORE INSERT OR UPDATE OF profile_id` trigger
on `records_person_links`, and `records_intake_consent_guard()`, a `BEFORE
INSERT OR UPDATE` trigger on `records_intake_requests` for a `consented` row,
are `SECURITY INVOKER` with `search_path = ''` and EXECUTE revoked from
`public`, `anon` and `authenticated`; only the service role writes either
table. Both take the lock of the written row's own org and person; the guard
then skips the row when that person is linked in that org.
`supabase/tests/church_records_household_anniversary_suite.sql` proves another
church's rows are unread and untouched.

## Church records households — service-key only, SECURITY INVOKER

`records_save_children_setting(_org_id, _on, _updated_by)`,
`records_replace_household_suggestions(_org_id, _connection_id, _suggestions)`,
`records_confirm_household(_org_id, _suggestion_id, _confirmed_by)`,
`records_apply_household_copy(_org_id, _connection_id, _family_id, _expected, _household, _values)`
and `records_sync_child_suggestions(_org_id, _connection_id, _family_id, _external_family_id, _children)`
(`20261210000000_church_records_households.sql`) are how server code writes a
church's children switch, the refresh's household suggestions, a church
admin's confirmation of one, a linked household's address and home phone and
their sources, and a household's suggested children. All are
`SECURITY INVOKER`, `set search_path = ''`, and executable by `service_role`
only, like `records_save_connection()`. Every statement filters on `_org_id`:
the settings row; the suggestions it deletes and inserts (a target household
not in that church is left out); in `records_confirm_household()` the refresh
claim it locks (`busy` while a refresh runs), the suggestion (`gone` for one
of another church), the profiles it locks and moves (`id = any(…) and org_id =
_org_id`, and everyone the suggestion was worked out from, each still linked
to the same person in the records, approved and in the household the
suggestion read, else `stale`), the person links it locks, the target household and its links, and the household it
creates (`org_id = _org_id`); in `records_apply_household_copy()` the
household it writes (`gone` for another church's, `unlinked` once unlinked or
linked through another connection, `stale` when a member saved since the
read); and in `records_sync_child_suggestions()` the switch, the household
link it locks (on the refresh's own connection) and
the suggestions it upserts and deletes. Callers pass an org from
`requireOrgAdmin()` (`lib/integrations/records/store.ts`,
`lib/integrations/records/refresh.ts`) or from the `forEachOrg()` iteration
(`refresh-church-records`). `records_org_settings`, `records_household_links`,
`records_household_values`, `records_household_suggestions` and
`records_child_suggestions` carry the restrictive isolation floor and composite
foreign keys; members hold only `select (org_id, suggest_children)` on the
switch, `select` on their own household's sources (a church admin, any in
their church), and `select` on their household's open suggested children
without the records' person id or photo token, only as its primary or spouse
and only while the switch is on. Nothing else is granted to any client role.
`supabase/tests/church_records_households_suite.sql` proves the boundary with
row counts.

## Suggested children RPCs — definer-function bypass surfaces

`records_add_suggested_child(_suggestion_id)` and
`records_dismiss_suggested_child(_suggestion_id)` (same migration) let a
household's primary or spouse add a suggested child to their household, as a
child without an account with no birth year, or dismiss one. They are
`SECURITY DEFINER` because members have no write grant on
`records_child_suggestions`. The org and household come only from
`auth.uid()`'s own profile (`org_id = app_current_org_id()`, locked), never a
parameter; the caller must be an approved member whose relationship is
`primary` or `spouse`, and the suggestion must be open, in that org and that
household, with the church's switch on. Anything else raises `RC001`, so
another household's or church's suggestion reads the same as a missing one.
The `family_members` row it inserts carries `_me.org_id` and `_me.family_id`;
the decision keeps no child details. An added suggestion keeps only the church's photo token, so the next refresh can store the child's photo and then clears it; a dismissed suggestion clears the token at once. `set search_path = ''`, everything
schema-qualified, EXECUTE revoked from `public` and `anon` and granted to
`authenticated` only. `supabase/tests/church_records_households_suite.sql`
covers another household, another church, a child, the switch off and a
decided suggestion.

## Church records live mode — service-key only, SECURITY INVOKER

`records_save_mode(_org_id, _mode, _updated_by)`,
`records_live_copied_count(_org_id)` and
`records_live_anniversary_households(_org_id)`
(`20261211000000_church_records_live.sql`) are how server code switches a
church between copying its records' details and showing them live, and counts
what Copy -> Live removes. All are `SECURITY INVOKER`, `set search_path = ''`,
and executable by `service_role` only. Every statement filters on `_org_id`:
the refresh claim it locks (`busy` while a refresh runs), the settings row it
upserts, and on Copy -> Live the profiles, household member rows and
households it clears (each `org_id = _org_id`, through that church's sources),
the sources it deletes and rewrites, and the open child suggestions it strips.
The caller passes an org from `requireOrgAdmin()`
(`lib/integrations/records/store.ts`, for
`app/api/admin/church-records/mode`). `records_live_value_guard()` and
`records_live_child_guard()` are `BEFORE INSERT OR UPDATE` triggers on
`records_field_values`, `records_household_values` and
`records_child_suggestions`: they read only the written row's own church's
mode (`org_id = new.org_id`) and refuse, in live mode, a source of an address,
birthday, anniversary or grade that is the church's or keeps its value, and a
suggested child's birthday or grade. They write nothing; EXECUTE is revoked
from `public`, `anon` and `authenticated` (a trigger still fires for every
role). `supabase/tests/church_records_live_suite.sql` covers the switch, the
guards and every `records_*` table across two churches.

## Live detail hiding — a definer-function bypass surface

`records_live_hide(_field, _hidden)` (same migration) lets a member hide, or
show again, a detail the directory shows live from the church's records: their
own birthday, or, as their household's `primary` or `spouse`, its address or
anniversary. It is `SECURITY DEFINER` because members have no write grant on
`records_field_values` or `records_household_values`. The org, person and
household come only from `auth.uid()`'s own profile (`org_id =
app_current_org_id()`), never a parameter; the church must be in live mode,
the person or household linked to the records, and the caller an approved
member. It writes or deletes only `cleared` rows with no church value, on
`org_id = _me.org_id` and the caller's own profile or household. Since
`20261215000000_church_records_household_anniversary.sql` the anniversary's is
one `records_household_anniversary` row for the caller's own household, with
the connection of a person linked in it (read `org_id = _me.org_id`). Anything else raises
`RC001`. `set search_path = ''`, everything schema-qualified, EXECUTE revoked
from `public` and `anon` and granted to `authenticated` only.
`supabase/tests/church_records_live_suite.sql` covers a household's spouse, a
household not linked, a person not linked, the grade and copy mode.

## Church records sending new people — service-key only, SECURITY INVOKER

`records_intake_consent(_org_id, _profile_id)`,
`records_intake_accept(_org_id, _profile_id)`,
`records_intake_withdraw(_org_id, _profile_id)` and
`records_intake_claim(_org_id, _profile_id, _accept_id)`
(`20261212000000_church_records_intake.sql`) are how server code records a
person's consent to be sent to their church's records, accepts it at profile
setup, keeps a withdrawal, and claims the one send they get. All four are
`SECURITY INVOKER`, `set search_path = ''`, and executable by `service_role`
only, like `records_save_connection()`. Every statement filters on `_org_id`:
the church's `records_intake_settings` row they lock for share (answering
`off`, storing nothing, when there is none), the person's
`records_person_links` row (answering `linked`, storing nothing), and the
`records_intake_requests` row they insert or update; a claim moves only a
`consented` row holding the given acceptance under the current `setting_id`.
The composite `(profile_id, org_id)` key refuses a profile of another
church. Callers pass the org from the setup link's `signup_token` row
(`app/api/auth/setup-account`) or the person's own RLS-scoped profile
(`app/api/church-records/intake`), through `lib/integrations/records/intake.ts`.
The `records_intake_settings_cleanup()` trigger, `after delete` on
`records_intake_settings`, deletes only that church's not-yet-sent consents
(`org_id = old.org_id`); it is `SECURITY INVOKER` with EXECUTE revoked from
`public`, `anon` and `authenticated`. The `records_intake_link_cleanup()`
trigger (`20261214000000_church_records_intake_link.sql`), `after insert or
update of profile_id` on `records_person_links`, deletes only the linked
person's `consented` row in the link's own church (`org_id = new.org_id and
profile_id = new.profile_id`), the same way. Both tables carry the restrictive
isolation floor and grant nothing to `anon` or `authenticated`.
`supabase/tests/church_records_intake_suite.sql` and `church_records_intake_link_suite.sql` prove the boundary.

## Church records member edits — definer-function bypass surfaces

`records_profile_member_edit()`, `records_household_member_edit()` and
`records_grade_member_edit()` (same migration) are `BEFORE UPDATE` triggers on
`profiles`, `family_units` (the anniversary columns) and `family_members`
(`graduation_year`). They are `SECURITY DEFINER` because they write
`records_field_values`, which no member may write: a member's edit or clear of
a value from the church's records marks it `changed` or `cleared` (or
`records` again when it is the church's value), and a locked field keeps its
old value. They act only when `current_setting('role')` is `anon` or
`authenticated`, so the service role's copy passes through. The org and person
come only from the row being updated (`old.org_id`, `old.id`,
`old.claimed_profile_id`), never a parameter, and every read and write of
`records_field_values` and `records_field_settings` filters on `old.org_id`;
the household trigger touches only the sources of profiles in that household
in that church. `records_household_value_edit()`
(`20261210000000_church_records_households.sql`) does the same for a linked
household's address and home phone: a `BEFORE UPDATE` trigger on
`family_units` that writes only `records_household_values` rows with
`org_id = old.org_id and family_id = old.id`, under the same role check,
`search_path` and EXECUTE revocation.
`20261215000000_church_records_household_anniversary.sql` replaces all four.
Each first reads the church's own connection (`records_connections where
org_id = old.org_id`) and writes nothing when there is none. A member's clear
is written as a `cleared` source even with none there yet, an `insert … on
conflict do update` with no church value, when the person
(`records_person_links where org_id = old.org_id and profile_id = old.id`, or
`old.claimed_profile_id`) or the household (`records_household_links where
org_id = old.org_id and family_id = old.id`) is linked in the same church.
Otherwise the profile and grade triggers write or delete only that person's
`records_pending_person_clears` row, and `records_household_value_edit()` only
that household's `records_pending_household_clears` row, with `org_id =
old.org_id` and the connection just read. The profile and grade triggers take
`records_person_lock(old.org_id, <person>)` before checking for the link. The
household trigger writes only the `records_household_anniversary` row with
`org_id = old.org_id and family_id = old.id`, taking the church's connection,
and no longer touches `records_field_values`. `set search_path = ''`,
everything schema-qualified, and EXECUTE revoked from `public`, `anon` and
`authenticated` (a trigger still fires for every role).

The same migration adds `records_pending_person_clears` and
`records_pending_household_clears`: `org_id uuid not null default
app_current_org_id()`, the restrictive isolation floor, composite foreign keys
to `profiles (id, org_id)` or `family_units (id, org_id)` and to
`records_connections (org_id, connection_id)` (so disconnecting drops them),
and nothing granted to `anon` or `authenticated`. Only the definer triggers
above, and `records_person_unlinked_keep_clears()` below, write them. `records_pending_clears_carry()`, an `AFTER INSERT OR UPDATE
OF profile_id` trigger on `records_person_links` and an `AFTER INSERT` trigger
on `records_household_links`, is `SECURITY INVOKER` (only the service role
writes links) with `search_path = ''` and EXECUTE revoked from `public`,
`anon` and `authenticated`: it copies the new link's own org and person (or
household) pending clears into `records_field_values` (or
`records_household_values`) as `cleared` and deletes them, every statement
filtered on `new.org_id`. `records_person_unlinked_keep_clears()`, a `BEFORE
DELETE` trigger on `records_person_links`, is `SECURITY DEFINER` because a
link also goes when its person is deleted: it takes the deleted link's own
org and person from `old`, takes that person's `records_person_lock()`, and,
while that link's connection and person still exist in `old.org_id`, copies
that person's `cleared` sources into `records_pending_person_clears` with
`org_id = old.org_id` and the link's own connection. `set search_path = ''`,
EXECUTE revoked from `public`, `anon` and `authenticated`.
`supabase/tests/church_records_household_anniversary_suite.sql` and
`tenancy_leak_suite.sql` prove another church's pending clears are unread.

## Messages — definer-function bypass surfaces

Every Messages `SECURITY DEFINER` function that
`supabase/migrations/20261231000000_encrypted_messages.sql` adds, and
`conversation_devices()` from
`supabase/migrations/20261231010000_messages_conversation_devices.sql`, listed
in this section. None of these is called from the web app, so the guard has
nothing to check; the phone app will call them. Each has `search_path = ''`
and schema-qualifies everything. The boundary the functions a phone calls
share: none of them takes the org as a parameter. It comes from the
conversation's own row, a changed row's own `org_id`, or `auth.uid()`'s own
profile, and every other row is matched to it before a write. The one function
only the server calls, `message_push_recipients()`, takes the org from its
caller, under its own heading below.

None of them is handed, stores or returns anything a person wrote, with one
exception: `message_report()` takes the reporter's readable copy of a message
and of up to five earlier messages.
`supabase/migrations/20261231030000_report_context_and_removals.sql` replaces
`message_report()` and adds the functions under "Reports: earlier messages,
photos and removals" below; the web app calls `message_report()`,
`report_dismiss()` and `report_remove_message()` from the cookie-bound request
client. `supabase/migrations/20261231200000_event_chat.sql` adds the functions
under "Event chats" below and replaces nine of the functions here. What each table holds is in
[`docs/design/MESSAGES-ENCRYPTION.md`](../design/MESSAGES-ENCRYPTION.md).

The same migration also replaces two functions inventoried in their own
sections, and neither statement above covers them: `delete_person()` (see
"Person deletion RPC"), which the web app calls through `deletePerson()` and
which takes `_org_id`, only compared with the target profile's org; and
`register_push_device()` (see "Phone registration RPCs"). It also adds
`storage_cleanup_pending_settle(_org_id)`, which is `SECURITY INVOKER` and for
the service role only (see "Pending file removals" below).

**Access helpers.** `conversation_reader(_conversation_id, _profile_id)` is the
one decision of who can read a conversation (rules in
[`tenancy-model.md`](tenancy-model.md), "Messages"). Tenant anchor: the
`conversations` row's `org_id`, which the person's profile must share. It
answers for any person, so EXECUTE is revoked from `public, anon,
authenticated`: it runs only inside the functions below.
`can_read_conversation(_conversation_id)` and
`can_post_conversation(_conversation_id)` call it with `auth.uid()`; the second
also refuses a direct message where either person has blocked the other, and an
event's chat that has closed.
`can_review_reports(_conversation_id)` is true for a church admin, or a leader
of the group for a group chat, with the conversation required to be in the
caller's org, or for a church admin when the conversation is gone and a report
in their own church still names it. These three are granted to `authenticated` only and are what the
table policies and the `message-photos` storage policies ask.
`conversation_readers(_conversation_id)` lists every person
`conversation_reader()` admits, for the broadcast trigger; it names who reads a
conversation, so EXECUTE is revoked from `public, anon, authenticated` too.
Tenant anchor: the `conversations` row's `org_id`, which every membership row
it reads must share. The `realtime.messages` policy asks none of these: it
admits a person to their own topic only (see "Triggers" below).

**Triggers** (EXECUTE revoked from every client role):

| Function | On | Does | Tenant anchor |
|---|---|---|---|
| `conversation_for_group_or_team()` | `groups`, `teams` insert | makes the group's or team's chat | the new row's `org_id` |
| `mls_messages_before_insert()` | `mls_messages` insert | refuses while Messages is off (`MS001`) and in an event's chat that has closed (`MS003`), for every role; stamps `created_at` | the new row's `org_id` |
| `mls_messages_broadcast()` | `mls_messages` insert, per statement | broadcasts the conversation id and the highest sequence number stored to the topic `messages:<profile_id>` of each person `conversation_readers()` returns at that moment, and nothing else | the inserted rows' `org_id` and `conversation_id` |
| `mls_messages_push()` | `mls_messages` insert of an application row with `notify`, per row | asks `send-message-pushes` over `pg_net` to push the row, with its `id` and `org_id` and nothing else, using the scheduled jobs' Vault secrets; notes the request id in `private.message_push_requests`; nothing without the secrets, and a failed request is a warning, never a refused message | the new row's `org_id` |
| `conversation_members_clamp_read_point()` | `conversation_members` insert, update of `last_read_seq` | holds the read point between 0 and the conversation's `last_seq` | the row's `org_id`, which the conversation must share |
| `conversation_membership_changed()` | `group_members` insert, delete and update of `group_id` or `profile_id`; `team_members` insert, delete and update of `team_id` or `profile_id`; `conversation_members` insert, delete and update of `left_at` | queues an add or a remove in `conversation_pending_changes` for the group's chat, the team's chat, or the direct message or chat, once it has its first commit; a row moved in place queues a remove for the old chat and an add for the new | the changed row's `org_id`, which the conversation must share |
| `device_changed()` | `devices` insert, delete | queues an add or a remove of that device in each conversation its owner is in that has its first commit | the device row's `org_id`, which each conversation must share |
| `device_keep_send_count()` | `devices` delete | records in `removed_device_sends` how many rows the device stored in the last 60 seconds, for its owner's send limit, and clears that person's older records | the device row's `org_id`, which the person and the counted rows must share |
| `conversation_queue_photo_cleanup()` | `conversations` delete | records every file under `<org_id>/messages/<conversation_id>/` in `storage_cleanup_pending`, unless the church itself is being deleted | the conversation row's `org_id`, which is also the key prefix |
| `message_removals_broadcast()` | `message_removals` insert, per statement | broadcasts the conversation id and the removed row's sequence number, as the same `rows` event, to the topic `messages:<profile_id>` of each person `conversation_readers()` returns at that moment, and nothing else | the inserted rows' `org_id` and `conversation_id` |
| `reported_message_queue_photo_cleanup()` | `reported_messages` delete | records every file under `<org_id>/reports/<report id>/` in `storage_cleanup_pending`, unless the church itself is being deleted | the report row's `org_id`, which is also the key prefix |

`mls_messages_broadcast()` is definer because no client role has an INSERT
policy on `realtime.messages`, and `realtime.send()` turns a refused insert
into a warning: as invoker it would deliver nothing and fail nothing. It
chooses the readers on every insert because the Realtime service checks a
channel only when it is joined: a topic per conversation would keep reaching
someone who left until they reconnected. Its payload holds no ciphertext, no
device and no person.

**Functions the phone calls** (EXECUTE revoked from `public, anon`, granted to
`authenticated`). Each starts from `messages_caller_org()`: the caller's own
profile, refused when missing or pending (`MS003`), and when Messages is off
for the calls marked † (`MS001`). Two do not, and refuse nothing:
`conversation_people()` asks `conversation_reader()` with `auth.uid()`, which
already leaves out a pending caller and a church with Messages off, and
returns no rows for either; `key_packages_remaining()` checks only that the
device is `auth.uid()`'s and returns its count whether or not Messages is on
or its owner is pending, since it hands out no package.

| Function | Who | Checks before writing |
|---|---|---|
| `conversation_start_direct(_other)` † | an approved member | the other person is an approved member with an account in the caller's org, shares a group with them, no block either way (`MS004`); one direct message per pair, under an advisory lock |
| `conversation_start_chat(_member_ids)` † | an approved member | every listed person passes the same check; 1 to 99 others. Takes no name |
| `conversation_add_members(_conversation_id, _member_ids)` † | someone in the chat | the conversation is a chat in the caller's org; every listed person not already in the chat passes the same check, and one already in it is skipped, neither checked nor refused; at most 100 people |
| `conversation_leave(_conversation_id)` | the caller, for their own row | a chat in the caller's org |
| `conversation_people(_conversation_id)` | someone in a direct message, a chat or an event's chat | returns profile ids only |
| `conversation_devices(_conversation_id)` † | someone who can read the conversation, by `can_read_conversation()` | the conversation is in the caller's org; returns `(device_id, profile_id)` pairs only, for the devices of every current reader and every device that stored a row in it, each device in the caller's org; nothing for anyone else. Added by `20261231010000_messages_conversation_devices.sql`, so a phone can check that the person an MLS credential names is the one the sending device is registered to |
| `team_chat_set(_team_id, _on)` | a team lead, someone with the teams permission in the team's group, or a church admin | the team is in the caller's org |
| `device_register(_device_id, _credential_key)` † | an approved member, for themself | the device id is new, or already theirs with the same key (`MS005` otherwise, one answer for both); at most five devices, under an advisory lock |
| `device_remove(_device_id)` | the device's owner | the device is theirs, in the caller's org (`MS006`) |
| `device_set_signed_out(_device_id, _locked_at)` | the device's owner, with Messages off too | the device is theirs, in the caller's org (`MS006`). Notes when the person signed out by hand on it, never later than now, and keeps an earlier time already there; null clears it. From `20270101190000_messages_signed_out_phones.sql`, which also has `device_register()` clear it |
| `key_packages_upload(_device_id, _key_packages)` † | the device's owner | the device is theirs, in the caller's org; each package at most 4,096 bytes; at most 100 unclaimed; a package the device uploaded before is skipped, claimed or not |
| `key_packages_remaining(_device_id)` | the device's owner | counts only when the device is `auth.uid()`'s; returns a number, never a package |
| `key_packages_claim(_conversation_id, _profile_id, _device_id)` † | someone who can post in the conversation | the conversation is in the caller's org, the caller can post in it, and the named person can read it, by `conversation_reader()` (`MS003`, one answer for every refusal), asked again after taking the claimer's lock; each package is stamped claimed as it is returned, under `for update skip locked`; at most two a day for one device and conversation, 20 a day for one device across all conversations, 1,000 an hour in all (`MS002`), and a call that reaches 1,000 stops there |
| `mls_message_send(_conversation_id, _device_id, _content_type, _epoch, _ciphertext, _id, _notify)` † | someone who can post in the conversation, from their own device | the conversation is in the caller's org and they can post (`MS003`); then, under a key share lock on the device row, the sender lock and a lock on the `conversations` row, in the order a device's removal takes them: the device is theirs, the rate limit (`MS002`), the epoch is the conversation's current one (`MS008`); assigns the next sequence number and records the caller in `mls_message_senders`. `_notify` marks an application row worth a notification and is ignored for a proposal. The six-argument form, which installed app versions call, is `SECURITY INVOKER` and calls this one with `_notify` false; added by `20261231020000_message_pushes.sql` |
| `conversation_commit(_conversation_id, _device_id, _epoch, _commit, _welcome_device_ids, _welcomes, _settles)` † | the same | the same, with the key share lock also on each welcome's device row, and each welcome's device is in the caller's org and belongs to someone who can read the conversation (`MS004`); deletes only pending changes of that conversation and org; a conversation's first commit queues an add for each device of a current reader in that org it carries no welcome for |
| `message_report(_message_id, _text, _note, _earlier, _photo_count)` † | someone who can read the message and didn't send it | the row is an application message in the caller's org and readable by them (`MS006`); the sender is read from `mls_message_senders`, so it stays known after the sending device is removed; stores the reporter's copy of the text, or none when the message has a photo, and how many photos it has (at most 10). `_earlier` is at most five `{message_id, text, has_photo}`: each must be a different application row of the same conversation and org from before the reported one (`MS005`), each sender is read from `mls_message_senders`, and they are stored in `reported_message_context` oldest first by the server's order. A report on an event's chat is marked to outlive its message, under a lock on that message, and has no foreign key to it. A repeat report returns the first and adds nothing. Replaces the three-argument function, whose call still resolves through the defaults; from `20261231030000_report_context_and_removals.sql` |
| `report_dismiss(_report_id)` | whoever `can_review_reports()` admits | the report is in the caller's org |
| `report_remove_message(_report_id)` | a church admin | the report is in the caller's org and reviewable by them (`MS006`), and the caller is a church admin by `is_admin()` (`MS003`): a group's leader sees a report on its chat but cannot remove. Writes one `message_removals` row with the report's own org, message and conversation, and closes every open report on that message in the org as `removed`, having locked them in one order. Calling it again changes nothing. A message already deleted with its event is `MS006` |

**Function only the server calls** (EXECUTE revoked from `public, anon,
authenticated`, granted to `service_role`). `message_push_recipients(_message_id,
_org_id)` is called by `send-message-pushes` with the `org_id` that the
`mls_messages` insert trigger sent it from the message's own row. It returns nothing unless the message row
carries `_org_id`, is an application row and is marked; then it returns
`conversation_readers()` of its conversation less its sender, members who
muted it and members who blocked the sender, as profile ids only. Added by
`20261231020000_message_pushes.sql`.

`push_devices_signed_in(_org_id, _tokens)`, the same grants, is called by
`supabase/functions/_shared/expo-push.ts` for `send-message-pushes`, just before
each batch, with the org the run is for. It returns those of the given push tokens
that are on a `push_devices` row of `_org_id` and whose sign-in is still in
`auth.sessions`; the rest get the push without its encrypted message. Added by
`20270101190000_messages_signed_out_phones.sql`.

**Function anyone may call, signed in or not** (granted to `anon` and
`authenticated`). `sign_in_state(_profile_id, _session_id)` answers `active`,
`ended` or `no_account`, for a phone that finds itself signed out and must know
before it deletes messages. It is `SECURITY DEFINER` to read `auth.users` and
`auth.sessions`, and reads no org-owned table, so it has no tenant anchor. It
returns one word about two random ids the caller already holds, so it can't be
used to list anyone. An unknown person reads as `no_account`, a sign-in that isn't
theirs as `ended`, and a missing id as `active`, which deletes nothing.

**`private.remove_signed_out_devices()`**, revoked from `public` and run by the
`remove-signed-out-devices-nightly` cron job as its owner, deletes the `devices`
rows with a `signed_out_at` 90 days back or more, for every church. Each delete
carries the row's own `org_id`, and the triggers on `devices` queue the phone's
removal from its conversations.

`conversation_list()` and `mls_messages_fetch()` are `SECURITY INVOKER`: they
read `conversations`, `conversation_members`, `mls_messages` and `devices`
through their policies. `messages_caller_org()`, `messageable_people()` and
`mls_send_lock()` and `mls_send_allowed()` are not definer and executable by no client role; they
run only inside the functions above.

Proof: `supabase/tests/messages_access_suite.sql` (access by kind, the switch,
starting and adding, blocks, reports), `messages_delivery_suite.sql` (devices,
key packages, the ordered log, welcomes, pending changes, the rate limit and
the column list of every table), `messages_realtime_suite.sql` (the
`realtime.messages` policy, who is told and what is broadcast), `messages_storage_suite.sql`
(the storage policies and the pending file removals) and
`messages_deletion_suite.sql` (`delete_person()`, `device_remove()` and
deleting a conversation), `messages_signed_out_phones_suite.sql` (a phone signed
out by hand, its removal after 90 days, `sign_in_state()` and
`push_devices_signed_in()`), `messages_sender_devices_suite.sql`
(`conversation_devices()`: a reader gets the pairs, someone who left still
resolves as a sender, anyone else gets nothing) and `message_pushes_suite.sql`
(the notify mark, the push request a marked row makes and what it carries,
and `message_push_recipients()`).

### Event chats

`supabase/migrations/20261231200000_event_chat.sql` adds these. All have
`search_path = ''`, and none takes an org from a client.

**Rules only other functions call** (EXECUTE revoked from `public, anon,
authenticated`):

| Function | Answers | Tenant anchor |
|---|---|---|
| `event_chat_host(_event_id, _profile_id)` | whether a named person hosts the event and is in its group: `can_manage_event()` for someone other than the caller, without its Pending check | the `events` row's `org_id`, on every row it reads |
| `event_chat_entitled(_event_id, _profile_id)` | whether a named person belongs in the chat: in the group, with an account, and a host or Going or Maybe by their own answer, not on the waiting list. Says nothing of the event's switches or of Pending, which `conversation_reader()` adds | the `events` row's `org_id`, on every row it reads |
| `event_chat_closes_at(_event_id)`, `event_chat_closed(_event_id, _at)` | when the chat turns read-only, and whether it has at a moment | their callers, which match the event to an org first |
| `event_chat_reconcile(_event_id, _profile_id)` | nothing: compares who belongs in the chat with `event_chat_people` and queues each add and remove in `conversation_pending_changes` | the `conversations` row's `org_id`, which every row it reads or writes carries |
| `event_chat_reconcile_group(_org_id, _group_id, _profile_id)` | nothing: the above for each event of a group that has a chat | `_org_id`, the changed row's own, passed by the triggers |

**Triggers** (EXECUTE revoked from every client role):

| Function | On | Does | Tenant anchor |
|---|---|---|---|
| `event_chat_event_changed()` | `events` insert, and update of what decides its chat | makes the event's chat the first time it is turned on for an event that does not repeat, then reconciles it | the event row's `org_id` |
| `event_chat_zone_changed()` | `organizations` update of `timezone` | reconciles each of the church's event chats | the changed row's `id` |
| `event_chat_people_changed()` | `rsvps`, `event_hosts`, `group_members`, `group_member_permissions`, `team_members`, `team_permissions`, `profiles` | reconciles the chats the change can add someone to or take them out of | the changed row's `org_id` |

**Granted to `authenticated`:**

| Function | Who | Checks |
|---|---|---|
| `event_chats()` | anyone; returns only the chats the caller is in | the conversation is in the caller's org and `conversation_reader()` admits them. Returns each chat's event, group, their names, when it closes and the last row stored before the caller came into it, never who answered what |
| `event_chat_hosts(_conversation_id, _profile_ids)` | someone in the chat (`MS006` for anyone else, and while it is off) | the conversation and each person are in the caller's org. Returns which of the named people host the event, so a phone can apply only a host's removal |
| `event_chat_mine(_conversation_id)` | anyone, about themselves | the conversation is in the caller's org. Whether they belong in the chat whatever its switches say, so a phone deletes its copy only when they are out |
| `conversation_closed(_conversation_id)` | anyone; one yes or no | the conversation is in the caller's org. For the `message-photos` delete policy |
| `message_deleted(reported_messages)` | anyone; read by the Reports page as a column | the report is in the caller's org, looked up again by id. Whether the reported message went with its event, which a reviewer cannot read from `mls_messages` |

Proof: `supabase/tests/event_chat_suite.sql`, and the event cases in
`messages_realtime_suite.sql`.

### Reports: earlier messages, photos and removals

`supabase/migrations/20261231030000_report_context_and_removals.sql` adds two
tables, three access helpers, the two functions and two triggers in the tables
above, and a bucket.

`reported_message_context` holds the earlier messages sent with a report, and
`message_removals` one row for each message a church admin removed. Both carry
the restrictive isolation policy, composite foreign keys and a SELECT policy
only: every write is a definer function's. A `message_removals` row is the
server's word that a church admin made the removal, since only
`report_remove_message()` writes it and it checks `is_admin()`; phones hide a
message because the row exists, never because of what another phone sent. It
is read by whoever can read the conversation, by `can_read_conversation()`,
and by whoever can review its reports.

**Access helpers**, each `SECURITY DEFINER`, `search_path = ''`, granted to
`authenticated` only, and each requiring the report to be in the caller's own
org (`app_current_org_id()`): none takes an org.

| Function | True when | Asked by |
|---|---|---|
| `report_readable(_report_id)` | the caller made the report, or `can_review_reports()` admits them | the SELECT policy on `reported_message_context` |
| `report_photo_reviewable(_report_id)` | `can_review_reports()` admits the caller; the reporter is not among them | the SELECT policy on `storage.objects` for `report-photos` |
| `report_photo_uploadable(_report_id, _file)` | the report is the caller's and open, and the file is `<n>.jpg` with `n` below the report's `photo_count` | the INSERT policy on `storage.objects` for `report-photos` |

**The `report-photos` bucket** is private, takes `image/jpeg` only, 3 MB at
most. Keys are `<org_id>/reports/<report id>/<n>.jpg`. Its two policies pin
every segment and ask the helpers above; there is no UPDATE or DELETE policy,
so a stored copy is never replaced and goes only through
`storage_cleanup_pending`. The reporter's phone uploads directly. No lint
reads these policies: `supabase/tests/messages_reports_suite.sql` is their
proof, with the rest of this section.

### Pending file removals

`storage_cleanup_pending` holds the key of each stored file nobody can use any
more: `delete_person()` writes one for each file the person uploaded to
`message-photos` and each photo sent with a report they made in
`report-photos`, with the org it resolved from the target's own profile,
`conversation_queue_photo_cleanup()` one for each file of a conversation that
is being deleted, with the conversation row's org, and
`reported_message_queue_photo_cleanup()` one for each photo of a report that
is being deleted, with the report row's org, and
`event_photo_queue_cleanup()` one for each cover photo an event stops using,
with the event row's org. A row goes only once
Storage confirms its file removed, so a Storage failure or a lost response
after the commit leaves the key to retry. The table has the restrictive
isolation policy and no permissive policy, and every grant to `anon` and
`authenticated` is revoked: only the service role and those four functions
touch it. `event_photo_queue_cleanup()` is a trigger function on `events`
(after an update of `cover_photo_url`, and before the delete of an event that is
not one date of another), `SECURITY DEFINER`, `search_path = ''`, EXECUTE revoked
from every client role: a host who may change the event has no grant on this
table. It takes the key from the event's own stored address, which a check
constraint holds to `<org_id>/events/<event_id>/`, or from Storage's listing of
that folder on a delete. A check constraint keeps every key under its row's `org_id` prefix.

Three service-role surfaces clear it, each filtered on an `org_id` from a
validated anchor: `removeMessagePhotoObjects()`,
`removeReportPhotoObjects()`, `removePendingEventPhotos()`, `removePendingTeamFiles()` and `removeTeamFile()` in `lib/storage/delete.ts` (see "Lib helpers"), the nightly `clean-up-expired-data` job (see "Edge Functions"),
and `storage_cleanup_pending_settle(_org_id)`, which the job calls with an id
from `listSweepOrgs()` to delete the church's rows whose file is already gone,
since Storage's `remove()` reports only the files it removed, or was stored
again after the row was written. That function is
`SECURITY INVOKER`, `search_path = ''`, EXECUTE revoked from `public, anon,
authenticated` and granted to `service_role` only. Pinned by
`messages_storage_suite.sql`, `messages_deletion_suite.sql`,
`messages_reports_suite.sql` and `event_cover_photo_suite.sql`.

### Messages backup

`supabase/migrations/20261231040000_messages_backups.sql` adds
`messages_backups`, one row per person holding their opened messages sealed on
their phone under a key derived from their Messages key, and
`messages_backup_tries`. Both carry `org_id` with the fail-closed default, the
restrictive isolation policy, and a composite foreign key to `profiles` with
`on delete cascade`, so `delete_person()` and account deletion take them.

`messages_backups` is owner-only: a person selects, inserts, updates and
deletes the row whose `profile_id` is `auth.uid()`. `authenticated` may select
`profile_id`, `org_id`, `key_id`, `updated_at`, `passkey_id` and
`passkey_sealed_key` but not `ciphertext`, may insert `profile_id`, `key_id`,
`ciphertext`, `passkey_id` and `passkey_sealed_key`, and update all of those but
`profile_id`
(`key_id` is a random id the phone makes with each key, never derived from it); `updated_at` is set
by a trigger. `20270101180000_messages_backup_passkey.sql` adds the two passkey
columns, both set or both null: the credential id of the person's passkey, and
their Messages key sealed on the phone with that passkey's secret, which the
server never sees. The trigger `messages_backups_drop_stale_passkey()`, with
invoker rights, clears both when `key_id` changes and they don't. `messages_backup_tries` has no permissive policy and no grant to
`anon` or `authenticated`.

| Function | Who | Checks before writing |
|---|---|---|
| `messages_backup_fetch()` | an approved member, for their own backup | the org comes from `messages_caller_org(false)`, the caller's own profile (`MS003` when missing or pending), never a parameter; under an advisory lock per person, drops the caller's tries older than an hour; with no backup row returns nothing and counts nothing; with five tries left in the hour returns only `wait_until`, the oldest try plus an hour, and counts nothing; otherwise records a try for the caller in that org and returns the caller's ciphertext and `key_id` |

`SECURITY DEFINER`, `search_path = ''`, EXECUTE revoked from `public, anon`
and granted to `authenticated`. It writes only the caller's own row in
`messages_backup_tries` and reads only the caller's own backup.

The limit counts reads, not wrong keys: the server holds nothing that could
check a key, so it can't tell a right one from a wrong one. A phone reads the
ciphertext once per try. A changed app could read it once and guess on its
own; the key's 120 random bits are what stop that.

Proof: `supabase/tests/messages_backup_suite.sql` (owner-only rows, no
ciphertext from the table, another person and another church, anon, five
tries an hour, the wait, the cascade with the profile).

### Passkeys

`supabase/migrations/20270101200000_passkey_sign_in.sql` adds
`messages_backup_passkeys`, one row for each passkey that opens a person's
backup: its credential id, the backup's `key_id` and the Messages key sealed
with that passkey's secret. It carries `org_id` with the fail-closed default,
the restrictive isolation policy and composite foreign keys, and only its owner
reads or writes it. The two older columns on `messages_backups` are deprecated,
and stay in step with the first of its rows. `messages_backup_replace()` and
`messages_backup_passkey_add()` are `SECURITY INVOKER`, so the caller's own
policies and grants decide every row.

Two tables in the `private` schema, which the API does not serve and no client
role can read, belong to a sign-in account and not to a church, so they carry no
`org_id`: `passkey_offers` (when the person was shown the one offer) and
`passkey_notices` (the "passkey added" emails still to send, with no address and
nothing of the passkey). Both go with the account.

| Function | Who | What it reads or writes, and its anchor |
|---|---|---|
| `own_passkey_state()` | a signed-in person | their own rows in `auth.webauthn_credentials` and `private.passkey_offers`, by `auth.uid()`; and which of their passkeys open their own backup, by `auth.uid()` and `app_request_org_id()`. Returns no public key |
| `passkey_offer_claim(_backup_on_here)` | a signed-in person | writes their own `private.passkey_offers` row, by `auth.uid()`, unless they have a passkey or a deleted one opens their backup. The parameter names nobody |
| `passkey_registered(_credential_id)` | anyone, signed out included | whether a passkey with that id is on any account, and nothing about whose. The sign-in page asks it which message to show. The ids are long random values that only the passkey's holder has |
| `passkey_added_notice()` | trigger on `auth.webauthn_credentials`, per insert | adds one `private.passkey_notices` row for the passkey's own account. A failure is a warning, never a refused passkey |
| `messages_backup_passkeys_guard()` | trigger on `messages_backup_passkeys` | refuses a row for a key that isn't the stored backup's, and more than 50 for one person, within the row's own `org_id` |
| `messages_backups_sync_passkeys()` | trigger on `messages_backups` | the written row's own `profile_id` and `org_id`: drops copies of an old key, and adds the passkey an older app wrote |
| `passkey_notices_claim(_limit)`, `passkey_notice_settle(_id, _outcome, _send_after)` | `service_role` only | the email queue. The claim returns each account's own sign-in address; no church's data is read |

All are `SECURITY DEFINER`, `search_path = ''`, with EXECUTE revoked from
`public` and granted only as above. Proof:
`supabase/tests/passkey_sign_in_suite.sql`, `messages_backup_suite.sql` and
`tenancy_leak_suite.sql`.

## Content reports — definer-function bypass surfaces

`supabase/migrations/20261231060000_content_reports_and_blocking.sql` adds
`content_reports` and five `SECURITY DEFINER` functions that write it. Each
has `search_path = ''`, schema-qualifies everything, and has EXECUTE revoked
from `public, anon`. None takes the org as a parameter: it comes from the
reported row or the report row, and is checked against the caller's own.

| Function | Who | Tenant anchor and checks |
|---|---|---|
| `content_report_file(_reporter, _kind, _target_id, _note)` | nobody directly (revoked from `authenticated` too); called only by the two below | the reported row's own `org_id`; `_reporter` must be a member or church admin of that org (`CR006`), and not the row's named writer or the profile itself (`CR004`). The copy is read from the row, never sent by a client. One report per reporter per row |
| `content_report(_kind, _target_id, _note)` | `authenticated`, for announcement comments and profiles | the row must carry `app_current_org_id()` and pass the same read test the caller's read policy uses (the announcement's, or the directory's), or for a profile share a group with the caller under `named_group_members()`, which a hidden person's does; otherwise `CR006`, the same as a missing row. Prayer kinds raise `CR005` |
| `prayer_content_report(_reporter, _kind, _target_id, _note)` | `service_role` only, from `app/api/reports/route.ts` | the reported row's own `org_id`, as `content_report_file()` checks. The route first reads the row on the request client and refuses the caller's own anonymous request or hidden-name comment by its keyed hash, which the database can't compute |
| `content_report_dismiss(_report_id)` | `authenticated`; church admins only (`CR003`) | the report row's `org_id` must be `app_current_org_id()`; a report in another church, closed or missing is `CR006`, checked by `row_count` |
| `content_report_delete(_report_id)` | `authenticated`; church admins only (`CR003`) | the report row's `org_id` must be `app_current_org_id()` (`CR006`); deletes the reported prayer request, prayer comment or announcement comment, or clears a profile's photo, only `where org_id = ` that org, and closes every open report on that row. A photo is cleared only while it is still the reported one: the same URL and, for the profile's own object, the same `storage.objects.version` the report recorded, so a new upload to the same key is never taken. Returns the cleared photo's URL only when `profile_photo_key()` finds it under `<org_id>/profiles/<reported profile id>/`, so `app/api/admin/reports/content/[id]/delete/route.ts` removes the file with `removeAvatarObjects()`, under the org from `resolveRequestOrgId()` and only below that org's `profiles/` folder; a URL naming any other object is cleared from the profile and the file stays |

Blocking adds `viewer_blocked(_author, _viewer)`, which is security invoker:
`blocked_people`'s own policies limit it to the caller's blocks in their org.

Proof: `supabase/tests/content_reports_suite.sql` and
`supabase/tests/blocked_content_suite.sql`.

## Household people count — a definer-function bypass surface

`supabase/migrations/20270101110000_household_people_counts.sql`. The printed
contact list shows a household's photo only when everyone in the household is
on the list. The rows a member can read leave out a person who is hidden from
the directory, pending or outside the member's groups, so the route cannot
tell from them whether someone is missing.

**`household_people_counts(_family_ids uuid[])`** returns one row for each
given household the caller can read: its id and how many `profiles` rows it
has, whatever their role, hide setting or groups. `SECURITY DEFINER` because
it counts profiles the caller's own reads leave out.

- **Org.** Resolved from `app_request_org_id()` only. The parameter only
  narrows: a household of another church, or one the caller cannot read,
  answers no row, the same as an id that does not exist.
- **Who it answers.** A household passes the `family_units` read policy's own
  test, `household_visible()` with the same arguments, so the function
  answers for no household the caller could not already select. A pending
  caller and an anonymous one get nothing.
- **What it returns.** An id the caller sent and a number. Never a name, a
  profile id, or which kind of person makes up the difference.
- **What it writes.** Nothing; it is `stable`.
- **Grants.** `revoke execute … from public, anon`; `grant execute … to
  authenticated`. `set search_path = ''`, every name schema-qualified.
- **Caller.** `app/api/groups/[groupId]/contact-list/route.ts`, on the
  request client, for the households with a photo among the list's people.
- **Proof.** `supabase/tests/household_people_counts_suite.sql`.

## Team couple households — a definer-function bypass surface

`supabase/migrations/20270101150000_household_relationships.sql`. A team's
page asks "Also add {name}?" about a spouse, which it can name only when the
household has exactly two people stored as Primary or Spouse. The rows the
viewer can read leave out hidden and pending people and people outside the
group, so the page cannot count them itself.

**`team_couple_households(_team_id uuid)`** returns the ids of the households
in the team's group with exactly two such `profiles` rows, whatever their
role, hide setting, groups or account. `SECURITY DEFINER` because it counts
profiles the caller's own reads leave out.

- **Org.** The `teams` row, whose `org_id` must equal `app_request_org_id()`;
  every join matches that `org_id`. The parameter only names the team.
- **Who it answers.** A caller who may add people to that team,
  `can_change_team_members(_team_id, false)`, the insert policy's own test.
  Anyone else, a pending caller included, gets no rows.
- **What it returns.** Household ids only, and only of a household with a
  Primary or Spouse in the group whose profile the caller can read: listed in
  the directory, in the caller's own household, or any for a church admin.
  No name, profile id or count. A household with more than two looks the same
  as one the caller cannot read.
- **What it writes.** Nothing; it is `stable`.
- **Grants.** `revoke execute … from public, anon`; `grant execute … to
  authenticated`. `set search_path = ''`, every name schema-qualified.
- **Callers.** `app/g/[groupId]/serving/[teamId]/page.tsx` on the request
  client, and the phone app (`mobile/src/data/servingTeamReads.ts`).
- **Proof.** `supabase/tests/team_couple_households_suite.sql`.

The same migration's `correct_household_primaries()` runs with its caller's
rights and is executable by no role the API can reach. It ran once, across
every church, from the migration.

## App routes and pages (41 sites)

| File | Why service-role is used | Org derived from | Scoped queries |
|------|--------------------------|------------------|----------------|
| `app/platform/page.tsx` | Platform overview counts every org across tenants; RLS pins a request to one org | Platform-admin authority: `getPlatformAdmin()` via the cookie-bound request client; cross-org by design, confined to `organizations` (tenant root) | `organizations` (id, status — deliberately unfiltered) |
| `app/platform/organizations/page.tsx` | Org list across tenants — the surface's purpose | Platform-admin authority (as above); confined to `organizations` (tenant root) | `organizations` (deliberately unfiltered list) |
| `app/platform/organizations/[id]/page.tsx` | Org detail + founding-admin request + the org's sending-domain row (for the custom-domain gate and stuck-cleanup cards) + its usage counts; all invisible to the caller's own-org RLS (the domain row is scoped to the org's own admins) | Platform-admin authority; org id from the route param | `organizations` `.eq("id", id)` (now also reads `custom_email_domain_enabled`); `access_requests` via `foundingRequestQuery(service, org.id)` from `firstAdminInvite.ts` (`.eq("org_id", orgId).eq("approved_role", "admin")`); `org_email_domains` `.eq("org_id", id)`; `usage_count_totals` via `readUsageTotals(service, org.id, …)` |
| `app/platform/usage/page.tsx` | Usage totals for every church and added together; RLS pins a request to one org | Platform-admin authority; cross-org by design | `organizations` (id, name — deliberately unfiltered); `usage_count_totals` via `readUsageTotals(service, org.id, …)` per church, `_org_id` = that row's id |
| `app/api/platform/organizations/route.ts` | `provision_organization()` is EXECUTE-granted to `service_role` only | Platform-admin authority; the RPC creates the org and derives everything from it transactionally | `rpc("provision_organization")`; then `sendFirstAdminInvite()` (see `firstAdminInvite.ts` below) with the org id the RPC returned |
| `app/api/platform/organizations/[id]/route.ts` | Status/branding/`custom_email_domain_enabled` writes on the tenant root, whose only org-admin write policy is the single-column `directory_visibility` UPDATE (the custom-domain flag is platform-operator-only by design: no grant to the org's own admin, this route is its sole write path) | Platform-admin authority; org id from the route param | `organizations` read + update `.eq("id", id)` (branding merged, never replaced) |
| `app/api/platform/organizations/firstAdminInvite.ts` | `sendFirstAdminInvite()`, called in-process by Add organization (`app/api/platform/organizations/route.ts`) and Send invite (`app/api/platform/organizations/[id]/invite-owner/route.ts`): mints the first admin's `signup_token` and sends their invite; the platform admin's own-org RLS could never reach the new org's request row | Platform-admin authority; org id is the one `provision_organization()` returned in the same request, or the route param behind the gate | `access_requests` select through the exported `foundingRequestQuery()` (`.eq("org_id", orgId).eq("approved_role", "admin")`, earliest by `created_at` then `id`; the church page reads the same query), email compared case-insensitively in code; token update on `.eq("id", row.id).eq("org_id", orgId)`, zero-row-checked; rollback update on the same filters + minted token; email branding via `resolveEmailBranding(orgId)` |
| `app/serving/go/page.tsx` | Unauthenticated, HMAC-signed serving link; no session exists to satisfy RLS | HMAC-validated `teams` row (`org_id` and `group_id`); link rejected when `profiles.org_id` disagrees | `group_settings` (link mode, on the team's `group_id`), `serving_team_settings`, `team_members`, `serving_signups` (all on `team_id`, including the following dates a booking would add, `.in("service_date", candidates)`), `team_members` with embedded `profiles` through `findSpouse()` (spouse, on `org_id` and `team_id`), `organizations` `.eq("id", org_id)` (the time zone that decides which dates have passed) |
| `app/serving/go/unsubscribe.tsx` | The landing for the link that stops serving emails, opened by a member without an account; no session exists to satisfy RLS | The HMAC-validated unsubscribe token (`verifyUnsubscribeToken()`), which names the profile and its org; a lookup error and no row both render the page's one invalid-link notice | `profiles` select of `id, email_announcements` `.eq("id", p).eq("org_id", o)`; read only, so opening the link changes nothing |
| `app/api/serving/unsubscribe/route.ts` | `POST` turns off serving emails for that member: the `List-Unsubscribe` one-click address and the landing's button; no session. The token is read from the query string only and is never logged. `GET` redirects to the landing and makes no client | The HMAC-validated unsubscribe token, as above; anything that does not verify is a 400 before a client is made, and zero rows updated is the same 400 | `profiles` update of `email_announcements: false` and nothing else, `.eq("id", p).eq("org_id", o).select("id")` |
| `app/g/[groupId]/serving/[teamId]/page.tsx` | Surfaces pending (never-logged-in) spouse profiles that RLS hides from the caller | Caller's own RLS-scoped profile | `team_members` with embedded `profiles` through `findSpouse()` (spouse, on `org_id` and `team_id`) |
| `app/api/family-invites/route.ts` | For an adult a church admin invited (`listed_as_adult`), whether an open household invite still blocks a new one depends on the setup link it led to, and only a church admin can read `access_requests`. The household learns no more than whether each of its own invites still works | The `family_members` row the caller's own RLS returned (`org_id` selected from it); a read error answers 500 | `access_requests` select of `invite_token`, `status`, `signup_token` and `token_expires_at` `.eq("org_id", familyMember.org_id).in("invite_token", …)` over the tokens of that person's open invites, read on the request client. For any other listing an open invite always blocks, and nothing is read. Nothing from the rows is returned |
| `app/api/family-invites/request/route.ts` | A household invitee files their access request before login; no session, and `access_requests` has no client INSERT policy | The `family_invites` row looked up by `token` alone (the org anchor); 404 on no row or an already-claimed invite, 500 on a lookup error | `access_requests` existing-request select `.eq("org_id", invite.org_id)`, which ignores an approval whose unused setup link has expired when the invite's listing is `listed_as_adult` (embedded in the invite read), and insert carrying `org_id: invite.org_id` and `invite_token: invite.token` |
| `app/api/family-invites/join/route.ts` | A signed-in household invitee joins the household; the claim writes another household's member row and the invite, which RLS does not let the invitee write | The `family_invites` row looked up by `token` alone (the org anchor); 404 on no row, a used invite or a stale member, 500 on a lookup error. The caller's own `profiles` row is read on the request client. Another address is refused (403); the invited address on a pending account or in another church gets the same 404 as a dead link, so another church's invite is never confirmed | `family_members` select `.eq("id", invite.family_member_id).eq("org_id", invite.org_id)`; `profiles` update of `family_id` / `relationship` (the listing's, or Other when it says Primary; someone already in the household keeps theirs against a Primary listing) on `(id, org_id)` and the `family_id` the check read (null or the invite's); on zero rows the profile's `family_id` is re-read on `(id, org_id)`, and only a household other than the invite's is a 409; when the caller had no household and this request made the link, `copyInFullAfterMove()` resets `records_person_state.copied_at` on `(org_id, profile_id)` with `invite.org_id`; a failure is logged and never fails the join; `family_members` claim on `(id, org_id, family_id)` and the `claimed_profile_id` the check read (null or the caller); `family_invites` accept on `(id, org_id, accepted_at IS NULL)`, last |
| `app/api/join/[token]/route.ts` | POST: `group_invite_redeem()` is EXECUTE-granted to `service_role` only, and the route holds the signup token it mails, which it does only when the function answers `signup_sent`; on `requested` it mails nothing. GET, the phone app's preview of the link, makes no service client of its own: it reads through `loadGroupInvite()` (`lib/groups/inviteLookup.ts`) and reads the caller's own `profiles` and `group_members` rows on the bearer-bound request client | The function resolves the org from the token row inside the transaction (`// org-anchor:` on the `.rpc()`); the returned `org_id` anchors the branding read and the rollback | `rpc("group_invite_redeem")`; `access_requests` token-clearing update `.eq("id", access_request_id).eq("org_id", org_id)` when the send fails |
| `app/api/serving/signups/route.ts` | Post-delete notification email lookups for affected members. The addresses a booking or change confirmation goes to are read by `lib/serving/addresses.ts` (below). A cancel by a member on a date someone who is not their spouse stays on removes only the caller's own attendee row, through `removeOwnPart()` (`lib/serving/server.ts`): the attendee delete policy admits only whoever made the sign-up. A sign-up the caller read with nobody on it is removed through `clearEmptySignup()` (same file), for whoever made it, the team's lead, someone who manages the group's teams, or a member of the team, checked on the request client first; anyone else gets 403. The delete policy refuses a team member who is no longer listed on it | The deleted signup row's own `org_id` (authorised by the RLS-checked delete); the link's group from its `teams` embed. For the own-part removal and the empty sign-up's removal, the `org_id` of the sign-up row the caller read through RLS, and the session's own `user.id` as the only profile removed | `team_members` (leaders, on `team_id`); `profiles` (`id, email`, on `org_id`); `serving_signups` update of `family_id` to null on `(id, org_id)`, then `serving_signup_attendees` delete on `(signup_id, profile_id, org_id)`, each checked for a row, then a read of who is left on `(signup_id, org_id)` and, when nobody is, the `serving_signups` delete on `(id, org_id)`; that read and delete alone for a sign-up nobody is on |
| `app/api/serving/link-action/route.ts` | Same HMAC signed-link pattern as `serving/go`; no session | HMAC-validated `teams` row (`org_id` and `group_id`); link rejected when `profiles.org_id` disagrees | `group_settings` (link mode), `serving_team_settings`, `team_members`, `serving_signups` (read/delete — cancel path; all on `team_id`; a sign-up nobody is on is deleted for any team member holding the link), on a date someone who is not the member's spouse stays on, `removeOwnPart()` instead of the delete (`serving_signups` update of `family_id` to null on `(id, org_id)`, then `serving_signup_attendees` delete on `(signup_id, profile_id, org_id)` for the link's own profile, each checked for a row, then a read of who is left on `(signup_id, org_id)` and, when nobody is, the `serving_signups` delete on `(id, org_id)`), `rpc(serving_signup_apply)` (once per date; the signup + attendee insert pair, one transaction; the function re-derives the org from the `teams` row and enforces it internally — CWA-47 / #313), `team_members` with embedded `profiles` through `findSpouse()` (spouse, on `org_id` and `team_id`), `organizations` `.eq("id", org_id)` (the time zone that decides which dates have passed) |
| `app/api/serving/broadcast/route.ts` | Sends a team's open dates to every team member by push, then by email, regardless of the caller's RLS visibility; the members' addresses and Push choices are not readable on the caller's request client. The send's `serving_broadcasts` row, with the sender's note, is inserted on the request client; the service client then sets its `recipient_count`, and clears the note when the send failed for everyone, because the people who can send a note cannot change one | RLS-scoped `teams` row (`org_id` and `group_id`); the caller must lead the team or hold its group's `teams` permission (a `team_members` read and `has_group_permission()` on the request client) | `team_members` (recipients, on `team_id` + `org_id`), `group_settings` (link mode, on `org_id` + `group_id`), `notification_choices` (`push_serving` off, on `org_id`, through `pushChoiceOff()` in `lib/notifications/pushFirst.ts`), `serving_broadcasts` (update, on `org_id` + the `id` the request client's insert returned) |
| `app/api/calendar/feed.ics/route.ts` | Bearer-token calendar subscription; no session | `calendar_subscription_tokens` row (`org_id` stamped at issuance); owner role re-checked; the owner's `group_members` rows are the group boundary | `group_members` (the owner's groups), `events` `.in("group_id", …)` (every repeating series whatever its start, and exception rows, cancelled ones included, by the original slot `series_occurrence_date` — they remove deleted and moved dates and mark cancelled ones), `event_removals` on `(org_id, profile_id)` (the owner's own removals; a failed read is a 500), `organizations` `.eq("id", org_id)` (the time zone series dates are expanded in), `group_settings` `.in("group_id", …)` (each group's calendar sharing defaults — join details, notes, location — which an event or series may override on its own row; a failed read is a 500), `serving_signups` `.in("teams.group_id", …)`, `profiles` (owner), token expiry update. A `?group=` outside the owner's groups yields an empty 200; a failed membership read is a 500 |
| `app/api/supper-club/feed.ics/route.ts` | Bearer-token Supper club calendar link; no session. The one unscoped read is the token lookup, because the token row is what resolves the person and their org | `supper_feed_tokens` row (the SHA-256 of the token; `org_id` stamped at issuance by the cookie client's DEFAULT); owner role re-checked; the owner's own `supper_party_members` rows and their seats are the boundary | `profiles` (owner role), token expiry update, `supper_party_members` `.eq("profile_id", owner)`, `supper_seats` `.in("party_id", the owner's parties)` with `left_at` null, `group_settings` (Supper club on), `supper_rotations` (published or ended), `suppers` `.in("table_id", the owner's tables)`, `supper_party_addresses` and `supper_party_members` `.in("party_id", those suppers' hosts)`, `profiles` (host names), `organizations` (time zone) — every chain `.eq("org_id", token row's org)`. A host's address goes on a supper only under the address policy's own rule: the host is still seated at the table, and one of their suppers there is one the owner's seat was in place for (`seated_at <= starts_at`). A missing, unknown, replaced or expired token, and a failed token read, all get the same `401` with `Cache-Control: private, no-store`; the feed itself is `private, max-age=300`. The token is never logged |
| `app/api/auth/setup-account/route.ts` | Pre-login account creation; no session yet, and the `auth.admin` API needs the service key | The `access_requests` token row looked up by `signup_token` alone (unscoped — the row is what resolves the org; `org_id` required non-null); a lookup error and no row each take the one invalid answer; the row embeds the invite link it was issued from through the composite `group_invite_id` FK, and a revoked invite answers expired | `auth.admin` `getUserById` / `createUser` (the row's email and name, `email_confirm`, `app_metadata.org_id` from the row) / `updateUserById` (retry of an unfinished setup only), all under the id derived from the token; `family_invites` select by the row's `invite_token` and update, `family_members` select of the listing's household, `relationship` and `claimed_profile_id` (an invite whose member has moved to another household is skipped), `profiles` update of `family_id` and `relationship` together (the listing's, or Other when it says Primary, is gone or is another account's; zero rows fatal) and `family_members` update on the invite's `family_id`, all `.eq("org_id", row.org_id)`; `access_requests` consume on `(id, org_id, signup_token)`, then on `(id, org_id)` when that changed no row, so a token that replaced this one mid-request is retired too; `group_invites` `revoked_at` select by the row's `group_invite_id` `.eq("org_id", row.org_id)`, before the account is created and again when creating it fails, so a revoke answers expired (`handle_new_user()` is what refuses the account); with `share: true`, the person's consent through `records_intake_consent(_org_id => row.org_id, …)` in `lib/integrations/records/intake.ts`, after the link is consumed (a failure is logged and never fails the setup). A token with no `access_requests` row is looked up once more, through `findMemberInvite()` in `app/api/auth/member-invite.ts`: `member_account_requests` by `token_hash` (the sha-256 of the token) and `kind = 'invite'`, unscoped because that row is what resolves the org; then `profiles` `.eq("id", row.member_id).eq("org_id", row.org_id)`, which must still be a `has_login = false` profile at the invited address; then `member_account_invite_claim(_request_id, _org_id => row.org_id, _token_hash)`, bound to the hash this request validated; then `auth.admin.updateUserById(row.member_id, …)` (the address the claim returned, the password, `email_confirm`, the ban lifted) and `member_account_invite_complete(_request_id, _org_id => row.org_id, _claim)`, repeated once when it answers with anything but its `MC001` refusal. A setup that does not finish calls `member_account_invite_fence()`: `NULL` means it finished after all; a new claim means the ban goes back on, then `member_account_invite_release()` under that claim; an error bans nothing, and the unused link works again once the five-minute hold lapses. A refused Auth write (`email_exists`, `weak_password`) releases the hold. No auth user and no profile is created on this path |
| `app/api/auth/verify-token/route.ts` | Pre-login token flow; no session yet | The `access_requests` token row itself (`org_id` selected and required non-null) | Token row is the anchor; the row embeds the invite link it was issued from through the composite `group_invite_id` FK, and a revoked invite answers expired; for a link with no live row, `auth.admin.getUserById` under the id derived from the token answers "already set up"; for a live link, whether the church sends new people to its records and its name, through `lib/integrations/records/intake.ts` with the row's `org_id` (a failed read leaves the box out). A token with no `access_requests` row is looked up once more through `findMemberInvite()` in `app/api/auth/member-invite.ts`, as in the row above: `member_account_requests` by `token_hash`, then the member's `profiles` row `.eq("org_id", row.org_id)`; a used request answers "already set up" and an expired one, or one whose member has another address, answers expired |
| `app/api/feedback/route.ts` | Rate-limit counts before and after the insert, and admin email fan-out (RLS exposes feedback only to admins) | Caller's own RLS-scoped profile | `feedback` (two counts), `profiles` (admin recipients — was a latent cross-tenant email leak; a correctness-under-change risk, not a live one at single-org scale) |
| `app/api/groups/[groupId]/requests/[requestId]/route.ts` | A leader approves someone new to two42 who asked through an invite link; the route stores the setup token it minted, and undoes the approval when that store or the setup email fails — the review function never takes a token, so no leader can choose one, and holders of the group's `members` permission cannot update `access_requests` | `resolveRequestOrgId()` on the cookie-bound request client; `review_group_access_request()` decides on that client from the request row's own org and group, and the route refuses a returned row whose `org_id` or `group_id` differs | `access_requests` update setting `signup_token` `.eq("id", requestId).eq("org_id", orgId).eq("status", "approved").eq("reviewed_by", user.id).is("signup_token", null)`; update back to `awaiting_leader` `.eq("id", requestId).eq("org_id", orgId).eq("status", "approved")` plus `.eq("signup_token", minted)` (send failed) or `.or("signup_token.is.null,signup_token.eq.<minted>")` (store failed, which may still have committed) |
| `app/api/group-invites/[inviteId]/revoke/route.ts` | Revoking an invite link also expires the account setup links people got from it; holders of the group's `members` permission cannot update `access_requests` | `resolveRequestOrgId()` on the cookie-bound request client; the invite is revoked on that client first, so its RLS policies prove the caller may manage it before any service write; 404 when the revoke matches no row | `access_requests` update of `token_expires_at` `.eq("org_id", orgId).eq("group_invite_id", inviteId).eq("status", "approved")`, a non-null `signup_token` and an expiry that is null or still ahead; zero rows is success |
| `app/api/auth/app-sign-in/route.ts` | The phone app hands its sign-in to the in-app browser, and only the admin API can make a one-time sign-in token without sending an email | No org: the member is the user the request's bearer token belongs to, checked with the Auth server by `verifiedBearerUser()`; cookies are never read, so a web page cannot make a code for its visitor. 401 without a verified bearer, 503 where the service key is not set (previews) | No table query: `auth.admin.generateLink({ type: "magiclink" })` for that user's own address only, refused unless the user it answers with is the bearer's. The hashed token is sealed (AES-256-GCM, key derived from the service key) with the user id, address, a same-site path and the time, and is spent only by `app/api/auth/app-sign-in/exchange/route.ts` on the cookie-bound request client within a minute; nothing about the code is logged |
| `app/api/groups/[groupId]/members/without-account/route.ts` | Adding a member who does not use two42 creates an auth user, and only the admin API can create one with a chosen id, no password and a ban | The `groups` row read on the cookie-bound request client inside `resolveRequestOrgId()`'s org; the caller then inserts the `member_without_account_adds` row on that client, so its RLS policy (church admin, the group's leader, or Manage members) proves the caller may add before any service call; 403 when it refuses | No table query: `auth.admin.createUser()` only, with the id of the row just inserted. `handle_new_user()` takes the org, group and name from that row, never from the call |
| `app/api/groups/[groupId]/members/[profileId]/invite/route.ts` | The hash of an invite's token is set by `member_account_invite_arm()`, which only `service_role` may execute, so the session that opened the invite can neither choose nor read the token | `resolveRequestOrgId()` on the cookie-bound request client, checked against the `request_org_id` that `member_without_account_invite()` returned on that same client | `member_account_invite_arm(_request_id, _org_id => orgId, _token_hash)` after the email has left; no `.from()` chain |
| `app/api/groups/[groupId]/members/[profileId]/link/route.ts` | The email asking an account holder to confirm a link goes to that account's address, and `profiles.email` is not readable on the request client | `resolveRequestOrgId()` on the cookie-bound request client. `member_without_account_link_request()` runs on that client first and refuses unless the caller is a church admin or a leader of the group and the account is a `has_login` profile in that same org; the row it returns must carry that org id, or the route stops before any service read | `profiles` `email` `.eq("id", accountId).eq("org_id", orgId)`; a failed or empty read withdraws the request |
| `app/api/household/link-member/route.ts` | Household manager updating another profile's `family_id` (RLS blocks cross-profile writes), then restarting that person's church records copy, which only the service key writes | Caller's own RLS-scoped profile; target's org asserted equal | `profiles` update of `family_id` and `relationship` on `(id, org_id, family_id IS NULL)`, with a request that names no relationship refused before the target is read; when it linked them, `copyInFullAfterMove()` resets `records_person_state.copied_at` on `(org_id, profile_id)`; all with the caller's `org_id`, a records failure logged and never failing the link |
| `app/api/events/[id]/ics/route.ts` | Bearer-token calendar subscription; no session | `calendar_subscription_tokens` row (`org_id` stamped at issuance); the owner's membership of the event's group re-checked | `events` (404 on cross-org id; a moved date's series row read on `(id, org_id, group_id)` for its meeting details and calendar sharing; a series' exception rows on `(series_id, org_id, group_id)`), `event_removals` on `(org_id, profile_id, event_id)` (the owner's own removals; a failed read is a 500), `organizations` `.eq("id", org_id)` (time zone), `group_settings` on `(org_id, group_id)` (the group's calendar sharing defaults), `group_members` (404 when the owner is not in the event's group), `profiles` (owner), token expiry update |
| `app/api/events/[id]/act/route.ts` | Sends the notice about a changed, cancelled, restored or deleted event by push, then by email; who is told, their phones, switches and addresses are not readable on the host's request client. The action itself runs on the request client, in `event_act()`, before this client is made | `app_request_org_id()` on the cookie-bound request client, before anything is saved; an error or no org is a 500 and saves nothing. The notice id comes from `event_act()`, never from the body | Passed to `sendNotice()` (`lib/events/sendNotice.ts`): `rpc("event_notice_outbox")` (Tier A), `event_notice_mark` and `event_notice_finish`, each with `_org_id`; `push_devices` in `_shared/expo-push.ts` on `org_id`; `queued_emails` insert with `org_id`; `resolveEmailBranding(orgId)`. The answer is `{ ok, missed }`: no name, number or reason |
| `app/api/admin/email-domain/route.ts` | Every method 404s before auth while `CUSTOM_SENDING_DOMAINS_ENABLED` (`lib/email/sendingDomains.ts`) is false. GET reads `organizations.custom_email_domain_enabled` through the service client; the admin's request client has no SELECT grant on that column. The `org_email_domains` row is read through the request client. POST gates on that flag, then claims the row through `org_email_domain_claim()` — the `service_role`-only RPC (see the "Email domain claim RPC" section above) that enforces the platform-wide domain cap atomically, so the route no longer holds an unscoped count read — then Resend `domains.create` returns `resend_domain_id`/`status`/`dns_records`, columns the admin's own client has no UPDATE grant on — the write must happen server-side (CWA-70 / #363); when the follow-up write fails and the Resend removal also fails, the row is kept as `status = 'cleanup_pending'` (server-set-only columns again) rather than deleted. DELETE now removes the Resend domain first and needs the same server-set-only writes when that fails | The caller's own RLS-scoped `profiles.org_id`, read on the request client; the `organizations` reads take `.eq("id", orgId)` (tenant root); the insert carries that `org_id` in its payload, and every subsequent read/write is predicate-scoped `.eq("org_id", orgId)` / `.eq("id", ...).eq("org_id", orgId)` | `organizations` `.eq("id", orgId)` (flag); `org_email_domains` existing-row select `.eq("org_id", orgId)`, unscoped head count (org-anchor), insert (payload: `org_id`, `domain`), update (`resend_domain_id`, `status`, `dns_records`, `cleanup_failed_at`) and rollback/remove deletes on `(id, org_id)` |
| `app/api/admin/email-domain/verify/route.ts` | 404s before auth while `CUSTOM_SENDING_DOMAINS_ENABLED` is false. POST handler: the `status`/`verified_at`/`last_checked_at` transition must not be writable by the admin's own client (same column grants as above) | The caller's own RLS-scoped `profiles.org_id`, read on the request client; target row fetched `.eq("org_id", orgId)` before any write | `org_email_domains` select `.eq("org_id", orgId)` + update on `(id, org_id)` |
| `app/api/platform/organizations/[id]/email-domain-cleanup/route.ts` | Platform-admin retry of a stuck Resend domain removal: the org's `org_email_domains` row is scoped to that org's own admins, so a platform operator finishing the cleanup from `/platform` needs the service client for both the read and the delete; the row's `cleanup_failed_at` is a server-set-only column besides | Platform-admin authority; org id from the route param, validated against an existing `organizations` row before any `org_email_domains` access | `organizations` `.eq("id", id)` (existence check); `org_email_domains` select `.eq("org_id", org.id)` (must be `cleanup_pending` with a `resend_domain_id`), update on `(id, org_id)` on a failed retry, delete on `(id, org_id)` zero-row-checked after Resend confirms removal |
| `app/api/reports/route.ts` | POST reports a prayer request or prayer comment. Only server code holding the author key can tell whether an anonymous request or a hidden-name comment is the caller's own, so `prayer_content_report()` is executable by `service_role` only. The target is read first on the request client (`prayer_wall`, `prayer_comments`), so the database decides the caller can read it; a private comment the database can't judge for this caller is read on the service key and kept only when the caller asked its request, as the prayer board shows it. Announcement comments and profiles go to `content_report()` on the request client | `app_request_org_id()` via `resolveRequestOrgId()` on the cookie- or bearer-bound request client; fails closed (401) on an error or NULL | `prayer_comments` select `.eq("org_id", orgId).eq("id").eq("only_asker", true)` when the request client returned no row; `prayer_content_report(_reporter = the signed-in user, …)` (org-anchor), which takes the org from the reported row and refuses a reporter of another org (`CR006`) or the named writer (`CR004`) |
| `app/api/teams/[teamId]/files/route.ts` | Lists a PDF on a team's page. The stored file is readable by nobody until it is listed, its uploader included, and `team_pdf_add()` is granted to `service_role` only, so no client can list a file whose content was not checked | `app_request_org_id()` on the cookie- or bearer-bound request client; an error or no org is a 503. `can_edit_team_page()` on the same client has answered yes before the service client is made | `storage.download()` from `team-files` of the key the route builds from that org, the team id and the item id, both checked to be uuids, never a key from the body; `rpc("team_pdf_add")` with `_org_id` set to that org, which matches it on every row |
| `app/g/[groupId]/prayer/requests/[requestId]/comments/route.ts` | POST posts a comment on a request. Only server code holding the prayer keys can seal the text and hash a hidden-name writer, so no client role writes `prayer_comments`. The request is read first on the request client (`prayer_wall`), so a caller the database won't let read it, a leader not on its prayer team included, gets a 404 before the service key is used | Caller's own RLS-scoped profile (`prayerWriter()` in `requests/context.ts`); the group from `getGroupMemberships()`, which 404s a non-member | `prayer_comments` insert carrying that `org_id` and the request id the request client returned. The comment id is generated here and bound into the ciphertext and the writer hash |
| `app/g/[groupId]/prayer/requests/[requestId]/comments/[commentId]/route.ts` | DELETE, for the comment's writer, the person who posted the request, or whoever the database says moderates it (`prayer_wall.can_moderate`). A hidden-name writer and an anonymous request's author are recognised only by their hash with the key | Caller's own RLS-scoped profile, as above; the request is read on the request client, so anyone who can't read it gets the same 404 as a missing comment | No service read. `prayer_comments` delete on `(id, org_id, request_id)`, plus, unless the caller posted or moderates the request, `writer_id = caller or writer_hash in authorHashes(…)`; a zero-row delete answers 404 |
| `app/g/[groupId]/prayer/requests/route.ts` | POST posts a prayer request, to the whole group or the group's prayer team. Only server code holding the prayer keys can seal the text and hash an anonymous author, so no client role writes `prayer_requests` at all | Caller's own RLS-scoped profile (`prayerWriter()` in `requests/context.ts`); the group from `getGroupMemberships()`, which 404s a non-member; the prayer team from `group_settings` read on the request client | `prayer_requests` insert carrying `org_id`, the verified `group_id` and, for the prayer team, its `audience` and `prayer_team_id`; the id is generated here and bound into the ciphertext |
| `app/g/[groupId]/prayer/requests/[requestId]/route.ts` | PATCH (mark answered, edit the text, switch between by-name and anonymous), for the author only, and DELETE, for the author or a moderator. The author of a hashed anonymous request is recognised only by recomputing the hash with the key, and the rewrite reseals the text | Caller's own RLS-scoped profile, as above; the request is read on the request client (`prayer_wall`), so the database decides whether the caller sees it and whether they moderate it (`can_moderate`). Only the author may edit and the author or a moderator may delete; anyone else gets the same 404 as a missing request | No service read. `prayer_requests` update and delete on `(id, org_id, group_id)` with the id the request client returned; the update is also guarded on the `updated_at` it read, so a write that read the row before a switch to anonymous cannot undo it |

## Lib helpers (18 sites)

Unlike the rows above — inherited from Phase 2 with their mitigations still
outstanding — this site was introduced *during* Phase 3 with its mitigation
already shipped. The "once org_id lands" framing does not apply; the risk
column below describes what a regression would cost, not a pending work item.

| File | Why service-role is used | Tenancy risk | Mitigation |
|------|--------------------------|--------------|------------|
| `lib/account/deletion.ts` | `deletePerson(orgId, personId, actorId?)` and `loadDeletionSummary(orgId, personId, viewer)` — the one path that deletes a person, from `DELETE /api/account` (themself) and `DELETE /api/admin/members/[id]` (a church admin). `delete_person()` is granted only to `service_role`. After it commits, and after the response, the team-lead notices read other people's rows. The confirmation reads a person's leaders and refusal flags, and their fund and household outcomes from `person_deletion_outcomes()` (granted only to `service_role`), which RLS would refuse a church admin or a member. Before the RPC it reads the church's hashed anonymous prayer requests and passes the ids whose author hash matches the person, since no foreign key reaches them, plus the ids of the person's anonymous requests not yet hashed, which the backfill could hash between that read and the profile cascade. It reads the church's hidden-name prayer comments the same way and passes the ids whose writer hash matches. Without the prayer keys, or on a failed read, the deletion fails rather than leave them | A wrong org would delete a person in another church, or show a church admin group content from it; a wrong id list would delete someone else's anonymous request or comment | `orgId` comes from the caller's own RLS-scoped profile (`currentPerson()` or `requireOrgAdmin()`), never the request, and `delete_person()` compares it with the target's own row. A self-delete's `personId` is the session's user id. Every read filters `org_id` except `platform_admins`, which has none and is keyed on a target already read inside the org. A church admin's summary carries counts, not fund or group names |
| `lib/account/export.ts` | `buildAccountExport(orgId, personId)` — a person's own download. An anonymous prayer request stores no author, only a hash, so it is matched to the person here by recomputing the hash over the church's hashed rows, and its text opened with the prayer key; a hidden-name prayer comment the same way, by its writer hash; memberships, RSVPs, answers for every date, head counts and removed cancelled events in groups the person has left aren't RLS-readable either, no client role reads `event_items` or `event_item_signups` (their own sign-ups on events' lists, their household's that they can change, and the items they added), and no client role reads `group_member_since` (their Member since in each group) or `account_dates` (the day their profile was made) | A dropped filter would put another person's data in the file | `orgId` and `personId` come from `currentPerson()`, the session and its RLS-scoped profile, never the request. Every chain filters `org_id` and this person, the household id read off their own profile row, or, for `access_requests`, the address on that row, matched exactly and case-insensitively. Unclaimed household entries are the one place other people appear, with their names and birth dates, because nothing records who typed them; entries claimed by someone else are excluded, and no other selected column names anyone else |
| `lib/prayer/board.ts` | `readPrayerBoard({ orgId, groupId, viewerId, keys })` — the group's prayer wall and its comments, opened, for the web prayer page (`app/g/[groupId]/prayer/page.tsx`) and the phone app's `GET /g/[groupId]/prayer/requests`. Reads the private comments the database can't judge. Comment text is sealed, and every comment the database can judge is read on the request client, under the `prayer_comments` read policy that also applies the request's audience. Whether a private comment written under a hidden name, or posted on an anonymous request, reaches the viewer depends on hashes only the server can compute, so those alone are read here; `openComments()` in `lib/prayer/commentThread.ts` drops every comment the viewer may not read before its text is opened, and writer ids never leave the server. No read policy filters this read, so `dropBlockedWriters()` leaves out a named writer the viewer blocked (read from `blocked_people` on the request client, `.eq("org_id")`), unless the viewer moderates the request, as the `prayer_comments` read policy does; being a church admin is no exception | Caller's own RLS-scoped profile (`profiles.org_id`), and a group the page (`requireActiveGroup()`) or the route (`prayerWriter()`, which 404s a non-member) checked the caller belongs to; the request ids are the wall rows the request client returned in the same render, so the database already decided the viewer can read each request | `prayer_comments` via `readHashOnlyPrivateComments(service, profile.org_id, …)`: `.eq("org_id")`, `.eq("only_asker", true)` and `.in("request_id", <the wall's ids>)`, with `writer_id is null` or the request anonymous; nothing is read when the wall is empty. Writer names are then read on the request client, so the profiles read policy decides which names show |
| `lib/storage/delete.ts` | `removeAvatarObjects(orgId, keys)`, `removeMessagePhotoObjects(orgId, keys)` and `removeReportPhotoObjects(orgId, keys)`, one client call between them — remove a deleted person's photos from `avatars`, their message photos from `message-photos` and the photos sent with their reports from `report-photos` after `delete_person()` commits, at most 1,000 keys per `remove()` call, then delete the `storage_cleanup_pending` row of each message photo and report photo Storage confirmed removed. There is no browser session by then, and a key from before org partitioning is unreachable by every RLS-constrained client | The client ignores the org partition on `storage.objects`, so a wrong key would remove another church's object. The guard flags this chain, since it is rooted at a service client, but its marker only records the reason and no check can see the key's value | The module owns its client and accepts none. `orgId` comes from the caller's validated anchor, and a key under another org is refused and reported as still stored; in `message-photos` any key not under `<orgId>/messages/` is refused, and in `report-photos` any key not under `<orgId>/reports/`. The keys come from `delete_person()`, which finds them from row ids it has already scoped to the org, never from a stored URL column the row's owner can write. The `storage_cleanup_pending` delete filters on `org_id = orgId` and the bucket, and names only keys Storage reported removed. `removePendingEventPhotos(orgId)` and `removePendingTeamFiles(orgId)`, a second client call between them, remove the files `storage_cleanup_pending` lists for `event-images` and `team-files`: their only callers, `POST /api/events/photos/clean-up` and `POST /api/teams/files/clean-up`, take `orgId` from the signed-in person's own `app_request_org_id()` and accept no key, so a caller chooses nothing but when. Each reads and deletes the rows on `org_id = orgId` and the bucket, and sends Storage only keys under `<orgId>/events/` or `<orgId>/teams/`. `removeTeamFile(orgId, key)` removes one PDF the files route refused, by the key that route built itself, and refuses a key outside `<orgId>/teams/`. This, the operator script and the nightly `clean-up-expired-data` job are the only service-role `message-photos`, `report-photos`, `event-images` and `team-files` removal sites |
| `lib/email/identity.ts` | `resolveEmailBranding(orgId)` — `orgId` is **required** — reads `organizations.branding` for callers that hold an explicit org id but no request-scoped session (e.g. `lib/serving/server.ts`, invoked from HMAC-signed link flows), and a second, org-scoped read of `org_email_domains` to resolve the per-org `From:` address. The link origin (`EmailBranding.baseUrl`) is the app's one canonical host, `siteConfig.url`, and needs no read. The genuinely request-scoped case is the separately named `resolveRequestEmailBranding()`: it resolves the org id via `resolveRequestOrgId()` on the cookie-bound request client, then runs the same service-role `org_email_domains` read for it — it has no live caller today and exists so that path must be typed out, never reached by omitting an argument | A missing filter on either table would leak another org's branding or sending domain into an email | The `organizations` read's `.eq("id", orgId)` and the `org_email_domains` read's `.eq("org_id", orgId)` are the only tenant boundaries, both mandatory; `orgId` is always either the caller's already-authorized id or the value `resolveRequestOrgId()` resolves for the current request — never a header, never a body field. `SENDING_DOMAIN` additionally gates the stored domain value itself (with `status = 'verified'`) before it can reach a `From:` header — see AGENTS.md's injection-boundary list. Branding on the request-scoped path still comes from the request-scoped client, so RLS applies — but that resolves to the *request* org, which can differ from the row's org, so any caller holding an authorized `org_id` must pass it. |
| `lib/groups/inviteLookup.ts` | `loadGroupInvite(token, route)` — the group invite link's row, read before login by the join page (`app/join/[token]/page.tsx`) and by the phone app's preview (`GET /api/join/[token]`); no session exists, and a signed-in member's group policies cannot see the invite before they join | The `group_invites` row looked up by `token` alone (unscoped — the row is what resolves the org, `// org-anchor:` on the chain), only for a well-formed uuid. A regression that read any other org-owned table here without the row's `org_id` would cross tenants for anyone holding a link | `group_invite_uses` count `.eq("invite_id", id).eq("org_id", org_id)`; the `groups` / `organizations` embeds ride the row's own FKs. Fails closed: a lookup error is `error` ("Couldn't load this invite."), no row or a dead link is `invalid` (the one invalid message). `groupInviteViewer()` decides the signed-in step from rows the caller read on its request client and takes no client |
| `lib/households/inviteLookup.ts` | `loadHouseholdInvite(token, route)` — the household invite link's row, read before login by the household join page (`app/join/family/[token]/page.tsx`) and by the phone app's preview (`POST /api/family-invites/preview`); no session exists | The `family_invites` row looked up by `token` alone (unscoped — the row is what resolves the org, `// org-anchor:` on the chain), only for a well-formed uuid. A regression that read any other org-owned table here without the row's `org_id` would cross tenants for anyone holding a link | The `family_members` / `family_units` embeds ride the row's own composite FKs. Fails closed: a lookup error is `error`, no row and an accepted invite are both `invalid`. Each caller reads the viewer's own `profiles` row on its request client and decides with `householdInviteVerdict()` |
| `lib/integrations/records/store.ts` | A church's connection to its records (its church management software, such as Rock RMS) and its person links, for the church admin's church records routes (`app/api/admin/church-records`, `app/api/admin/church-records/links`, `app/api/admin/church-records/links/[profileId]`). `records_connections` holds the provider's key sealed with `RECORDS_KEY_SECRET` (`lib/integrations/records/crypto.ts`), and no client role has any privilege on it or on `records_person_links`, so the key and its ciphertext never reach a browser. It also reads and saves the church's copy settings, and reads the refresh's last run, the people waiting for a copy and the Needs review list (`records_field_settings`, `records_refresh_state`, `records_person_state`, and the reviewed people's names from `profiles`), for `app/api/admin/church-records/copy`. For `app/api/admin/church-records/households` it reads the household suggestions with the named people's and households' names (`records_household_suggestions`, `records_org_settings`, `records_refresh_state`, `profiles`, `family_units`), and saves the children switch and confirms suggestions. For `app/api/admin/church-records/mode` it reads and saves the church's copy or live mode (`records_org_settings`, through `records_save_mode()`) and the count Copy -> Live would remove (`records_live_copied_count()`). For the directory's live details (`lib/integrations/records/live.ts`, `app/api/directory/live`) it reads the mode, the connection, and, for exactly the profile, household and household member ids the viewer's own RLS-scoped directory read returned, their person and household links, which fields come from the records, their sources' states (never a church value) and the added children's record ids (`records_person_links`, `records_field_settings`, `records_field_values`, `records_household_links`, `records_household_values`, `records_child_suggestions`). The module owns its client and accepts none | A dropped filter would show or replace another church's connection, open another church's key for this church's requests, or link or unlink another church's people | `orgId` is always `requireOrgAdmin()`'s, the admin's own RLS-scoped profile, or, for the directory's live details, `app_request_org_id()` resolved through the viewer's own cookie-bound request client (`resolveRequestOrgId()`, failing closed to no live details on an error or NULL), never the request. Every read and delete filters `.eq("org_id", orgId)`, every insert carries `org_id: orgId`, saving goes through `records_save_connection(_org_id => orgId, …)`, settings through `records_save_field_settings(_org_id => orgId, …)`, the children switch through `records_save_children_setting(_org_id => orgId, …)` and confirmations through `records_confirm_household(_org_id => orgId, …)`, a `SECURITY INVOKER` function only the service role may execute, which touches only that church's row in one transaction; the sealed key is bound to its church and provider, so one copied onto another church's row fails to open. The links' composite `(profile_id, org_id)` key refuses a profile from another church, and their `(org_id, connection_id)` key into `records_connections` refuses links for a church with no connection, or for a connection replaced since the links were checked |
| `lib/integrations/records/intake.ts` | Sending new people to a church's records. The church's setting and its write key, sealed with `RECORDS_KEY_SECRET` under a label of its own (`records_intake_settings`), and each person's consent and once-only send (`records_intake_requests`); no client role has any privilege on either. For the church admin's `app/api/admin/church-records/intake` and `…/intake/destinations` it reads, saves and deletes the setting, opens the write key, and counts the sends. For sign-up (`app/api/auth/verify-token`, `app/api/auth/setup-account`) it reads whether the church sends new people and its name (`organizations` `.eq("id", orgId)`), and records a consent through `records_intake_consent()`. For profile setup (`app/profile/setup/page.tsx`, `app/api/church-records/intake`) it reads whether to offer the box (the setting, the person's link and request row), accepts or withdraws a consent through `records_intake_accept()` and `records_intake_withdraw()`, and claims and records the one send through `records_intake_claim()`. The module owns its client and accepts none | A dropped filter would open another church's write key, send a person to another church's records, show another church's counts, or let one church's setting send another church's people | `orgId` is `requireOrgAdmin()`'s for the admin routes, the `signup_token` row's `org_id` for sign-up, and for profile setup the person's own profile's `org_id` read on their cookie-bound request client — never the request body. Every read and delete filters `.eq("org_id", orgId)`, the upsert carries `org_id: orgId`, and every function takes `_org_id => orgId`. The sealed write key is bound to its church and to the provider's write label, so it can't open as another church's key or as the read key. The requests' composite `(profile_id, org_id)` key refuses a profile from another church, and the setting's `(org_id, connection_id)` key into `records_connections` drops it with the connection |
| `lib/integrations/records/photo.ts` | `storeRecordsPhoto(orgId, profileId, bytes)` — stores a photo copied from a church's records during the church admin's Refresh now (`lib/integrations/records/refresh.ts`). There is no member session for the person whose photo it is, and the church admin's own storage write arm covers only their household | The client ignores the org partition on `storage.objects`, so a wrong prefix would write into another church's folder | The key is `orgObjectPath(orgId, relObjectPath("profiles", profileId, "records-photo"))` with `orgId` from `requireOrgAdmin()`, and `profileId` a linked profile read on that org. The chain carries an `org-anchor` marker because storage has no `org_id` column; the key's first segment is the boundary. `photo.test.ts` holds the key to the nightly function's `recordsPhotoKey()`. An added child's photo goes the same way to `orgObjectPath(orgId, relObjectPath("family-members", familyMemberId, "records-photo"))`, for a `family_members` row read on that org |
| `lib/integrations/records/refresh.ts` | `refreshNow(orgId, loaded)` — the church admin's Refresh now (`app/api/admin/church-records/refresh`), the same refresh the nightly `refresh-church-records` runs. It writes other people's profiles and the service-only records tables | A dropped filter in the shared refresh would copy into, or list for review, another church's people | `orgId` is `requireOrgAdmin()`'s. The client goes only to `refreshOrg()` (`supabase/functions/_shared/records-refresh.ts`), whose every chain filters `.eq("org_id", orgId)`, carries `org_id` on each upsert, or passes `_org_id` to `records_apply_copy()` and the household functions; the guard's edge tier checks that file and `tests/records-refresh_test.ts` asserts the org on every chain against a recording fake |
| `lib/members/invite.ts` | `findExistingInvitees(orgId, emails)` and `sendMemberInvite(invite)` — the one path a church admin's invitations take, one person from `/admin/members/invite` (`app/api/admin/members/invite`) or many from the importer (`app/api/admin/invite-bulk`). `access_requests` has no INSERT policy for any client role, so the approved request carrying the signup token can only be written server-side; the household rows (`family_members`, `family_invites`) and every rollback delete use the same client so a failed send leaves nothing behind (`family_invites` has no DELETE policy) | An unscoped existing-account read would report, or skip, another org's people; an insert without `org_id`, or a household id from another org, would admit the invitee to the wrong church | `orgId` is the caller's `requireOrgAdmin()` result — the admin's own RLS-scoped profile row — never a body field. The `profiles` / `access_requests` reads filter `.eq("org_id", orgId)`; every insert carries `org_id: orgId`; every rollback delete is on `(id or signup_token, org_id)`. The body's household id reaches only the `family_members` insert, whose composite `(family_id, org_id)` FK rejects a household outside `orgId`. That insert carries the relationship the church admin chose, which the route's validator limits to Child, Spouse, Parent, Sibling or Other, and `listed_as_adult: true`, which only this path sets |
| `lib/serving/addresses.ts` | `withAddresses(people, orgId)` — the addresses a serving confirmation, a change notice or a leader's "You're serving" email goes to, with each person's role, serving-email switch and whether they can sign in (`has_login`). The app does not read `profiles.email` on the request client, and a spouse may hide theirs | A dropped filter would read, and then mail, another church's people by id | `orgId` is never a parameter of the request: a sign-up passes the RLS-read `teams` row's `org_id`, a spouse change and a leader's change the RLS-read `serving_signups` row's, and a leader's add the `signup_org_id` that `serving_signup_assign()` returned. `profiles` (`id, email, role, email_announcements`) `.eq("org_id", orgId).in("id", …)` over people the rpc or the request client already validated. A failed read sends nothing |
| `lib/email/queue.ts` | `queueForNextReset(payload, target)` — `sendEmail()` (`lib/email/send.ts`) calls it for any email Resend refuses for its daily or monthly quota, and for every later email from that server instance until the reset, so `send-announcement-pushes` sends them after the reset. `queued_emails` is writable by `service_role` only | A wrong `org_id` would file one church's email under another; the payload and address are the caller's own, so no other church's data is read | Insert only, no read. The `orgId` is the one the email's branding was resolved for — `resolveEmailBranding(orgId)` with the org id its caller already validated, or the `resolveRequestOrgId()` org in `resolveRequestEmailBranding()` — or, for `lib/supperClub/notify.ts`, the `resolveRequestOrgId()` org the Supper club routes hold. An email whose branding resolved no org is not queued. `profile_id` is a recipient the caller read inside that org, or null; the composite `(profile_id, org_id)` foreign key refuses a person from another church. A failed insert is logged and the send fails as it did before |
| `lib/messages/reportEmail.ts` | `notifyChurchAdminsOfReport(orgId, reportId)` — the email to a church's admins that a message was reported, sent after `POST /api/messages/reports` stores a new report. A member can't read admins' addresses, so the read is on the service client | An email fan-out: an unscoped read here would tell every church's admins of one church's report. The email carries no message text and no names, only a link to `/admin/reports` | `orgId` is the `org_id` of the report row the reporter's own cookie- or bearer-bound client read back after `message_report()` stored it — row security shows a person only their own reports — never a value from the request body. One chain, `profiles` `.eq("org_id", orgId)` `.eq("role", "admin")`. Pinned as a Tier A fan-out (`profiles`) in `scripts/check-service-role-org-scope.mjs` |
| `lib/events/sendMessage.ts` | `sendHostMessage(started, run)` and `hostMessageResult(orgId, messageId, run)` — a host's message about an event, sent by push and by email from `POST /api/events/[id]/messages`, and the result a repeated request finds. A host may not read who gets a message, their addresses or their phones, and the outcome of each send is service-only | A push and email fan-out: an unscoped read here would send one church's message to another's members. Pushes and emails cannot be recalled | `orgId` and `messageId` come from the row `event_message_start()` returned to the host's own cookie- or bearer-bound client, after it checked they host the event — never from the request body. `event_message_outbox`, `event_message_mark` and `event_message_finish` each take `_org_id`, `event_messages` is read `.eq("org_id", orgId)`, and `push_devices` is read by the shared `_shared/expo-push.ts` on the same org. The outbox call is pinned as a Tier A fan-out in `scripts/check-service-role-org-scope.mjs`. No reader is ever returned to the caller |
| `lib/supperClub/notify.ts` | `notifyTablesPublished(orgId, rotationId, profileIds)`, `notifySuppersMoved(orgId, moves, actorId)` and `prepareDateDeletedEmails(orgId, dateId, actorId)` — the Supper club notices sent from the app by push, then by email (a person's tables once published, a supper's new date once moved, a supper that is off once its rotation date is deleted). The recipients' addresses, Push choices and phones are readable only on the service client | A push and email fan-out: an unscoped read here would tell another church's members, and the moved-supper email names a table's dates. Pushes and emails cannot be recalled | `orgId` comes only from `resolveRequestOrgId()` on the cookie client in the publish, move and delete-date routes. Publish and move send after the write passed row security. The delete-date route reads its recipients first, because the delete takes the suppers and seats they come from, and sends only once the cookie client's delete has removed the date — row security keeps it to holders of the group's `supper_club` permission (its leaders always), so a caller who may not delete it gets nothing sent. Every chain is `.eq("org_id", orgId)`; recipients come only from the seats of the tables concerned (`supper_seats` of the rotation, or of the moved or deleted suppers' tables) and from the profile ids `supper_tables_publish()` returned, then drop pending people and anyone neither notice may reach: an email needs an address and `email_supper_club` on, a push an account and `notification_choices.push_supper_club` not off (`pushChoiceOff()`, on the same `orgId`). The push carries the rotation, date and host's name and never an address; it and the email go through `sendPushFirst()` in `lib/notifications/pushFirst.ts` under the same `orgId`. An email over Resend's quota is queued under the same `orgId` (`lib/email/queue.ts`). Pinned as a Tier A fan-out (`supper_party_members`) in `scripts/check-service-role-org-scope.mjs` |
| `lib/notifications/pushFirst.ts` | `sendPushFirst(orgId, people, options)` — push first for the notices a person's action sends from the web app: the open dates from `POST /api/serving/broadcast` and the Supper club notices in `lib/supperClub/notify.ts`. It opens a service client only when someone may get a push, and hands it to `createExpoPusher()` (`_shared/expo-push.ts`), which reads `push_devices`: a person's phones are readable only by that person. `pushChoiceOff(client, orgId, profileIds, column)` in the same file opens no client of its own | A push fan-out: phones read without the church would take another church's notice, and a push cannot be recalled | `orgId` is the church the caller already resolved — the RLS-read `teams` row in the broadcast route, `resolveRequestOrgId()` in the Supper club routes — never a value from the request body, and every person passed in was read inside it. `push_devices` is read by the shared `_shared/expo-push.ts` on that `orgId`, the same read the event notices use. `pushChoiceOff()` reads `notification_choices` `.eq("org_id", orgId)` on the client it is given, takes that `orgId` as an argument for the same reason, and throws when the read fails, so nobody is pushed against a choice that could not be read. No phone address or choice is returned to the caller: only counts |

`lib/branding.ts` is deliberately **not** a service-role site: `getOrgBranding()`
uses the request-scoped `createClient()`, so RLS narrows `organizations` to the
request org and no `.eq()` filter is needed. That contrast is exactly why
`lib/email/identity.ts` above — which *does* use the service client — must
carry `.eq("id", orgId)`. `getOrgBranding()` takes no argument: the org is
whatever the session resolves, and an anonymous request resolves none.
`getRequestBranding()` is the root layout's wrapper around it, gating on an
authenticated session before ever calling `getOrgBranding()` so an anonymous
request is branded with the platform defaults without a query.

## Edge Functions (7 sites)

All seven run with no session context and resolve the service key
from configured environment variables: a manual `SUPABASE_SECRET_KEY` override
(local/self-host only — the hosted platform reserves the prefix), then the
platform-injected `SUPABASE_SECRET_KEYS` map, then the legacy
`SUPABASE_SERVICE_ROLE_KEY` (see `resolveServiceKey()` in
`supabase/functions/_shared/service-key.ts`, shared by all seven), not
`createServiceClient()`. Six are meant to run on a schedule; five are
scheduled by migrations, and `refresh-church-records` is scheduled by the
operator. `send-message-pushes` is not scheduled: the `mls_messages_push`
trigger calls it, once per marked message.

Tenant iteration is `listActiveOrgs()` (`supabase/functions/_shared/orgs.ts`),
with `forEachOrg()` for the reminder functions. `listActiveOrgs()` filters
`organizations` on `.eq("status", "active")`, so a **suspended org is
skipped** — a suspended tenant must not email its members. This is currently
the only place `organizations.status` changes what happens *to a tenant*: it
gates no access path and no org helper consults it, so suspending an org
stops its reminder email and its nightly cleanup, and nothing else. The platform surfaces in the
table above do read and write the column — `app/platform/page.tsx` and
`app/platform/organizations/**` display it, and the platform org route sets
it — but that is the operator UI reporting and editing the flag, not the
flag enforcing anything (see
[`tenancy-model.md`](tenancy-model.md), Known limits).

`send-event-reminders` runs in the mode its cron body names
(`{"mode":"dates"}`, `_shared/event-reminders.ts`). Per church from
`listActiveOrgs()`, it makes four reads of `events` (repeating events,
rows starting within a week, dates edited or deleted on their own, and single
events that start later than that week but whose `reply_by` falls inside it), a
fifth by `id` for the series of a date it read whose series row starts
later than that week, and one of `group_settings` (the groups that turned reminders off), each on
`org_id`, bound to `org.id` from the `forEachOrg()` callback; works out the
dates due in pure code (`_shared/event-reminder-due.ts`,
`_shared/event-dates.ts`); and calls `event_notice_claim()` for each date
with `_org_id` bound to the same `org.id`. Every send is claimed in that call
before Expo or Resend is called. A person is pushed first: `pushed_at` is set on
their `event_reminder_sends` row before the push, `_shared/expo-push.ts` reads
`push_devices` on `org_id` (the same `org.id`), `is_paused = false` and the
claimed `profile_id`s, and whoever no phone took is mailed under an
`Idempotency-Key` built from the record's key. Each is settled on
`event_reminder_sends` with `org_id` (again `org.id`), the kind, `event_id`,
`occurrence_date` and `profile_id`. A firing stops starting sends at a time
budget and releases what it claimed; the 16:00 and 17:00 firings finish it. At
the end of the firing it deletes the phones Expo reported as no longer
registered with `.eq("org_id", …)` bound to the church the phone was pushed
for. `tests/event-reminders_test.ts` asserts the org on every chain and call
against a recording fake, and `tests/event-reminder-due_test.ts` the due rules
on both sides of each bound and across both clock changes.

Then it tells each host on Once a day (`_shared/event-answer-notices.ts`), only
through the `event_answer_*` functions above, each with `_org_id` bound to the
`org.id` of the same iteration; phones are read on that `org_id` as well.
`tests/event-answer-notices_test.ts` asserts the org on every call.

A body that names no mode, names any other, or does not parse is refused
with 400 and nothing is read or sent (`runsDatesMode()`). `send-serving-reminders` keeps its team loop,
reads `teams.group_id` with the team name, and resolves the serving link
mode per group through `resolveGroupLinkMode()` (`group_settings`, on
`org_id` + `group_id`, memoised per org run); every `serving_*` query is on
`team_id`, and both its reminder and its open-date emails skip pending
profiles. `_shared/groups.ts` is pure, with recorded-chain tests under
`supabase/functions/tests/`.

The serving reminders run hourly (`_shared/serving-hourly.ts`). Each firing
decides from the church's clock alone whether any team could be due, so a
church outside 6 AM to 10 PM costs no query; a church inside it costs one
`serving_team_settings` read with its `teams` and today's
`serving_reminder_passes` and `serving_reminder_sends` embedded (FK
traversals from the org-filtered parent); and only teams due with a reminder
still unsent reach `serving_reminder_claim()`, one call per church with the
church's id from `listActiveOrgs()`. The claim returns, for each person, whether
an email and whether a push may reach them, read inside that church, so the
run reads no switch itself. Push first: it sets `pushed_at` on the rows it is
about to push (`org_id`, `team_id`, `send_date`, `profile_id`) before the push
goes out through `_shared/expo-push.ts`, which reads `push_devices` on the
same org id, and clears it when the push service refuses the push or finds no
phone; a person a push reached gets no email. A row nothing can reach, with
Email off and no push to send, is deleted on the same four columns. Every
email is claimed in that call before Resend is called, carries an
`Idempotency-Key` built from the record's key, and every row is settled on
`serving_reminder_sends` with `org_id`, `team_id`, `send_date` and
`profile_id`. Resend's rate limit stops the firing's emails and not its
pushes. The run stops starting new teams at a time
budget and leaves the rest to the next firing; the record keeps that safe.
`tests/serving-hourly_test.ts` asserts the query count per church against a
recording fake, and `tests/serving-due_test.ts` the due rules across both
clock changes.

Audit result (CWA-58, re-audited with the group flip): every query chain
across both entry points and the two shared modules carries an explicit
`org_id` predicate (or an explicit `org_id` on insert) plus `group_id` /
`team_id` where the row is group- or team-owned; the nested embeds are FK
traversals from org-filtered parents, which the composite `(col, org_id)`
FKs keep inside the tenant; the one `organizations` read is the tenant
root, filtered on `status`. The guard proves each predicate is present;
which variable it binds is review-enforced.

`listActiveOrgs()` also selects `organizations.timezone` on that same
org-anchored read: `send-event-reminders` formats each reminder's event time
through `_shared/event-time.ts` in that zone, so the mail shows the org's
wall clock rather than the runtime's (UTC), and `send-serving-reminders` reads
the date a run acts on through `reminderRun()` in `_shared/serving-dates.ts`.
The database stores only exact
IANA names (`organizations_timezone_check()`), so the function passes the
stored name to `Intl` as is; a name `Intl` rejects fails that org's groups into
`failedItems[]`, never a wrong time. No new query and no new service-role call site.

Once Resend answers a reminder with its quota, that reminder and every later
one in the firing, for every church, go to `queued_emails` through
`sendOrKeep()` in `_shared/email-queue.ts`, which upserts the row with the
`org_id` of the `forEachOrg()` iteration and the claimed `profile_id`, under
the reminder's own idempotency key. An event reminder's row also carries its
event and date. The reminder is then settled as sent.

| File | Why service-role is used | Historical tenancy risk | Mitigation |
|------|--------------------------|-------------------------|------------|
| `supabase/functions/send-event-reminders/index.ts` | Cron job; reads events and sends reminders with no user session | Reminder fan-out iterates all rows across orgs | Refuses any caller but a service key. **Implemented (Phase 3, #212):** iterates active orgs via `_shared/orgs.ts`, every query filtered on `org_id`, per-org failures isolated so one org cannot suppress another's send. **Dates mode:** events read on `org_id`, the dates due worked out in pure code, and each date's recipients chosen and claimed in `event_notice_claim()` with `_org_id` from the same iteration; `event_date_is_on()`, with the same `_org_id`, is asked before each email and each page of pushes, and a failed check sends nothing; pushes and settles on `org_id`; per-event failures in `failedItems[]`. A body with no mode is refused. **Branding (CWA-56, #322):** `organizations.branding` rides along on the already-org-anchored `listActiveOrgs()` select — no new service-role call site, no new unscoped query — and is validated by `_shared/branding.ts` (a mirror of `lib/branding.ts` + `lib/email/identity.ts`) before reaching any CSS or RFC 5322 sink. **Link origin:** every link is built on the one canonical host (the `SITE_URL` function secret) — no query. **Time zone:** `organizations.timezone` rides along on the same `listActiveOrgs()` select and formats the reminder's event time |
| `supabase/functions/send-serving-reminders/index.ts` | Cron job; reads serving signups and tells assignees by push or by email with no user session | Same as `send-event-reminders` | Refuses any caller but a service key. **Implemented (Phase 3, #212):** same per-org iteration and `org_id` filters; `resolveCanSign` org-scoped; `serving_broadcasts` audit rows stamped with the processed row's org, not a constant. **Branding (CWA-56, #322):** same `listActiveOrgs()` ride-along, validated by `_shared/branding.ts`. **Link origin:** the same canonical `SITE_URL`, threaded into every cancel/signup/team-page link. **Per-team isolation (CWA-50, #316):** a failing team is recorded in the run summary's `failedItems[]` keyed by `team_id` — ids, never org-defined team names, in operator diagnostics. **Group scope:** the link mode is per group (`group_settings` through `_shared/groups.ts`), every `serving_*` query is on `team_id`, and links open `/g/<group_id>/serving/<team_id>`. **Push first:** the hourly reminders and the monthly open dates go as a push to whoever may have one, and by email to whoever no push is known to have reached. `push_devices` is read by `_shared/expo-push.ts` on the org id being processed; the monthly run reads `notification_choices` (`push_serving`) `.eq("org_id", orgId)` for the team's members in `_shared/serving-monthly.ts`, and the hourly run takes each person's choices from `serving_reminder_claim()`. A push carries the team's name and the date, and opens the team's page in the app |
| `supabase/functions/send-announcement-pushes/index.ts` | Cron job; pushes each new announcement to the phones of its group's members and queues its email, pushes each new comment on an announcement to the person who wrote the announcement, emails and pushes the people who moved in from an event's waiting list, tells each host who chose Each answer about the answers to their event, sends each new event's invitation to the members of its group, tells a person a host assigned to an item or a job, emails the owner of an account a passkey was added to, then sends what is due in `queued_emails`, with no user session. Sends with `EXPO_ACCESS_TOKEN` when the secret is set, and through Resend with `RESEND_API_KEY` | A dropped filter would push or email one church's announcement to another church's members, tell one church's member about a comment in another, or send one church's queued email to another church's members | Refuses any caller but a service key. Iterates active orgs through `forEachOrg()`; the announcements, `group_members` and `profiles` reads are each `.eq("org_id", org.id)`, the claim and `queued_emails` inserts carry the same `org_id`, and the `push_devices` read and delete in `_shared/expo-push.ts` filter on it too. The comment run in `_shared/announcement-comment-pushes.ts` reads `announcement_comments`, `group_members` and `profiles` each `.eq("org_id", org.id)`, reaches the announcement only as an embed of that org-filtered comment, and claims in `announcement_comment_push_sends` with the same `org_id`. The waiting-list run in `_shared/event-spot-notices.ts` gets its people from `event_spot_notices_claim()` with `_org_id`, settles `event_spot_notices` with `.eq("org_id", org.id)` and queues its emails with the same `org_id`. The answers run in `_shared/event-answer-notices.ts` goes only through the `event_answer_*` functions, each with `_org_id`; its notices carry the event's title, the names and the answers, never a note, a food need or an answer to a question. The invitations run in `_shared/event-invitations.ts` goes only through `event_invitations_open()`, `event_invitation_claim()` and `event_invitation_mark()`, each with `_org_id`, and pushes through `pushEach()` with the same org; its push and email carry the event's title, group, time, place, reply-by date and the first names the claim returned for the person's own household, never a meeting link, a passcode, who added the event or who else was told. Every `queued_emails` read, claim, update and delete in `_shared/email-queue.ts` is `.eq("org_id", org.id)`, and the due rows come from `queued_emails_due()` with the same `_org_id`. The only announcement details pushed are its title, its group's name and its ids; a comment's push carries the announcement's title and ids and never the comment's text; the email carries its title and body |
| `supabase/functions/send-message-pushes/index.ts` | Called by the `mls_messages_push` trigger over `pg_net`, with the service key from Vault, for each new message its sender's phone marked worth a notification; pushes it to the phones of the conversation's readers, with no user session. Sends with `EXPO_ACCESS_TOKEN` when the secret is set | A dropped or wrong filter would push one church's message, its conversation id and its ciphertext, to another church's members' phones, or to someone who left the conversation | Refuses any caller but a service key. Its org anchor is the `mls_messages` row: the request carries the row's `id` and `org_id`, both written by the trigger from the row itself and never by a client, and `_shared/message-pushes.ts` reads the row `.eq("id", …).eq("org_id", …)`, so a pair that doesn't match a row in that church pushes nothing. The readers come only from `message_push_recipients()`, called with the same `_org_id`, a `SECURITY DEFINER` function that requires the row to carry that org and returns `conversation_readers()` of its conversation (current members, Messages on, not pending, profile in the conversation's org) less the sender, members who muted it and members who blocked the sender; `service_role` only. The `push_devices` read and delete in `_shared/expo-push.ts` filter on the same `org_id` and on `messages = true`. The push carries the conversation id, the sequence number and the ciphertext, never text, an author or a mention; the log carries ids and counts. `tests/message-pushes_test.ts` asserts the org on every chain and the RPC, and `supabase/tests/message_pushes_suite.sql` the recipients |
| `supabase/functions/clean-up-expired-data/index.ts` | Cron job; deletes expired requests, invites, feedback, serving, event and supper reminder passes older than 35 days (through `serving_reminder_passes_prune()`, `event_reminder_passes_prune()` and `supper_reminder_passes_prune()`, at most 500 per call, their sends through the foreign key), what hosts were told about answers 35 days after the date (through `event_answer_changes_prune()`, the same way), notices about an event that hold no note for its page after a day (through `event_notices_prune()`, the same way), usage counts older than 13 months (through `usage_counts_prune()`, the same way) and, for a church that opted in, prayer requests, with no user session. Then removes the files `storage_cleanup_pending` lists from `message-photos`, `report-photos`, `event-images` and `team-files`, at most 1,000 per call and 10 calls per church for each bucket, and deletes the row of each file Storage confirmed removed, after `storage_cleanup_pending_settle()` clears the rows whose file is already gone | A delete missing its filter removes another church's data for good; a key from another church sent to Storage removes another church's file | Refuses any caller but a service key. Iterates active orgs, one org-filtered delete per rule, failures isolated per step and per org. The storage sweep iterates every org from `listSweepOrgs()`, suspended ones included, since a suspension never pauses deleting data, and reads and deletes `storage_cleanup_pending` with `org_id` and the bucket on every chain, passes `_org_id` to the settle, and sends Storage only keys under `<orgId>/messages/` for `message-photos`, `<orgId>/reports/` for `report-photos`, `<orgId>/events/` for `event-images` and `<orgId>/teams/` for `team-files`. The rules and their boundaries are unit-tested in `tests/retention_test.ts`, `tests/cleanup_test.ts` and `tests/storage_cleanup_test.ts` |
| `supabase/functions/send-supper-reminders/index.ts` | Cron job; tells each Supper club table the day before its supper, by push or by email, with no user session | The email carries the host's address, so a recipient from the wrong table or church would learn a home address | Refuses any caller but a service key. Iterates active orgs through `forEachOrg()`; `_shared/supper-reminders.ts` reads `group_settings` (Supper club on), `supper_rotations` (published) and `suppers` in a UTC window, each `.eq("org_id", org.id)` — the `suppers` read is pinned as a Tier A fan-out. Recipients come only from `supper_reminder_claim()`, called with the same `_org_id`, which reads the seats of that supper's table in that org. The email's details (`supper_seats`, `supper_party_members`, `profiles`, `supper_replies`, `supper_party_addresses`, and `supper_contributions` when the rotation's bring list is on) are each `.eq("org_id", org.id)` and keyed on the claimed supper. Settles `supper_reminder_sends` on `org_id` plus its key, and sets `pushed_at` there, on the same columns, before a push goes out. **Push first:** a person the claim returns with `push_on` gets a push through `_shared/expo-push.ts`, which reads `push_devices` on `org.id`, and the email only when no push is known to have reached them and the claim returned `email_on`. The push carries the date and the host's name and never the address. Links use `SITE_URL` only. Pure due-date logic in `_shared/supper-reminder-due.ts` |
| `supabase/functions/refresh-church-records/index.ts` | Nightly; copies details from each connected church's records into two42 and lists people for review, with no user session. Needs `RECORDS_KEY_SECRET` (and `RECORDS_KEY_SECRET_PREVIOUS` during a rotation) in the function's secrets to open each church's key; without it the run does nothing | A dropped filter would copy one church's people into another's profiles, or open a church's key for another | Refuses any caller but a service key. Before opening any key, `assertAddressGuard()` proves the runtime refuses a loopback address, or the run stops. Iterates active orgs through `forEachOrg()`; reads `records_connections` `.eq("org_id", org.id)` and opens the key with `openKey(secrets, org.id, …)`, which fails for a key sealed for another church. `refreshOrg()` (`_shared/records-refresh.ts`) filters every read on `org_id` and carries it on every write, and copies through `records_apply_copy()` with `_org_id` bound to the same `org.id`; photos go to `<org.id>/profiles/<profile>/records-photo.jpg` and an added child's to `<org.id>/family-members/<id>/records-photo.jpg` (`_shared/records-photo.ts`). Households are written only through the service-key household functions with `_org_id` bound to the same `org.id`. Nothing read from the records is logged; the response names failed orgs by id only |

`send-announcement-pushes` runs every 5 minutes. Per church from
`listActiveOrgs()`, `_shared/announcement-pushes.ts` reads the announcements
published in the last day on `org_id`, claims them by inserting
`announcement_push_sends` rows that carry the same `org_id` (a row already
there is skipped, so nothing is pushed twice), reads each claimed
announcement's `group_members` on `org_id` + `group_id` and their non-pending
`profiles` on `org_id`, and pushes through `_shared/expo-push.ts` to the
phones with `announcements = true` that are not paused.
It also takes over claims older than ten minutes that were never attempted,
with an update on `org_id` + `announcement_id` guarded on `attempted_at is
null`, and marks each claim attempted, on the same keys, just before its push.
An announcement whose recipients cannot be read is released with a delete on
`org_id` + `announcement_id` and retried at the next firing.
Before a claim is marked attempted, the announcement's email is queued for
each of those people whose `email_group_announcements` is on, read on
`org_id`, as `queued_emails` rows carrying the same `org_id`, keyed per
announcement and person so adding them again adds nothing. Then, per church
again, `_shared/email-queue.ts` deletes that church's expired rows, calls
`queued_event_emails_prune()` with the same `org_id`, claims its
due rows with an update on `org_id` + `id`, sends each under its own
idempotency key, and deletes it on `org_id` + `id` once sent. A quota answer
from Resend moves the rest to the next 00:00 UTC on `org_id` + `id`.
`tests/email-queue_test.ts` asserts the org on every chain.
`tests/announcement-pushes_test.ts` and `tests/expo-push_test.ts` assert the
org on every chain against recording fakes.

In the same firing, per church again, `_shared/announcement-comment-pushes.ts`
reads the `announcement_comments` written in the last day on `org_id`, each
with its announcement's group, title and author embedded through the
composite `(announcement_id, org_id)` key, so the embed cannot leave the
comment's church. It drops a comment the announcement's author wrote and one
whose announcement has no author, claims the rest by inserting
`announcement_comment_push_sends` rows that carry the same `org_id`, takes
over stale unattempted claims and marks each attempted on `org_id` +
`comment_id`, and checks on `org_id` that the author is still in the group
(`group_members`) and not pending (`profiles`) before pushing to that one
person's phones with `announcements = true`. A comment whose reads fail is
released with a delete on `org_id` + `comment_id`.
`tests/announcement-comment-pushes_test.ts` asserts the org on every chain.

In the same firing, per church again, `_shared/event-invitations.ts` calls
`event_invitations_open()`, then `event_invitation_claim()` and
`event_invitation_mark()` for each event it returned, every call carrying that
church's `_org_id` and nothing read off a request. It makes no `.from()` chain
of its own. `tests/event-invitations_test.ts` asserts the org on every call.

In the same firing, per church again, `_shared/event-item-notices.ts` calls
`event_item_notices_claim()` and `event_item_notices_mark()`, every call
carrying that church's `_org_id` and nothing read off a request. It makes no
`.from()` chain of its own. `tests/event-item-notices_test.ts` asserts the org
on every call. The nightly cleanup calls `event_item_notices_prune()` the same
way.

In the same firing, per church again, `_shared/team-request-notices.ts` calls
`team_join_notices_claim()` and `team_join_notices_mark()`, every call carrying
that church's `_org_id` and nothing read off a request. It makes no `.from()`
chain of its own. `tests/team-request-notices_test.ts` asserts the org on every
call. The nightly cleanup calls `team_join_notices_prune()` the same way.

In the same firing, per church again, `_shared/family-notices.ts` calls
`family_link_notices_claim()` and `family_link_notices_mark()`, every call
carrying that church's `_org_id` and nothing read off a request. It makes no
`.from()` chain of its own. `tests/family-notices_test.ts` asserts the org on
every call. The nightly cleanup calls `family_link_notices_prune()` the same way.

All seven check their own caller first, because each acts unattended: the
reminder and push jobs send email and pushes that cannot be recalled, the cleanup job deletes
data that cannot be restored, and the records refresh writes members' profiles. The gateway's JWT check does not stand in for this,
since it also passes tokens that are not the scheduler's. Each handler is wrapped in
`serviceKeyCallerOnly()` (`_shared/caller-auth.ts`), so nothing in it runs until
`isServiceKeyCaller()` has compared the bearer token with every service key in
the environment; anything else gets a 401 and a log line that names no token.
Every key, because the vault's `cron_service_role_key` may not be the one
`resolveServiceKey()` picks. A 401 in `net._http_response` means the vault key
matches none of them, and nothing was sent or deleted. pg_cron, through
`private.schedule_edge_reminder()`, is the only caller of these functions but
`send-message-pushes`, whose one caller is the `mls_messages_push()` trigger,
with the same Vault key.

`cleanUpOrg()` (`_shared/cleanup.ts`) runs one delete per rule, each
with `.eq("org_id", orgId)` bound to an id from `listActiveOrgs()`, and reads
the church's setting with `.eq("id", orgId)` on the tenant root. It logs and
returns per-org counts only; a step that fails is reported with a 500, never as
a zero, and the church's other rules and the other churches still run. The
counts are rows the deletes matched: `group_invite_uses` and `prayer_responses`
go with their parent through the foreign key and are not counted. It never
deletes an `organizations` row.

## Operator scripts (3 sites)

Not app code: these run from an operator's shell, in no request path. Each
reads the service key straight from `process.env`
(`SUPABASE_SECRET_KEY`, falling back to `SUPABASE_SERVICE_ROLE_KEY`) rather
than through `createServiceClient()` or `resolveServiceKey()` — a third
service-key entry point, and the reason `npm run guard:tenancy` cannot see
it. Like "Edge Functions", this section is prose-and-table only: the guard
parses the "App routes and pages" and "Lib helpers" sections and cross-checks
each of their rows against a real `createServiceClient()` call site, so a row
for a `scripts/` file there would *fail* the guard.

(Section headings are referenced here by name, never as literal `##` markdown
— the guard locates a section with a plain `indexOf`, so an inline `##` in
prose above the real heading silently becomes the section it parses.)

| File | Why service-role is used | Tenancy risk | Mitigation |
|------|--------------------------|--------------|------------|
| `scripts/rekey-storage-objects.mjs` | One-time re-key of pre-CWA-57 storage objects onto `<org_id>/<kind>/<entity_id>/<file>`. A legacy un-prefixed key is unreachable by every RLS-constrained **mutation** — its first path segment is not an org id, so the new restrictive floor on `storage.objects` matches no row for it and no `anon`/`authenticated` principal can move or delete it. That was write-only exposure while the buckets were public (the object kept serving on `/object/public/*`, which bypassed RLS — the state this script runs in, since it is a precondition for the CWA-59 / #333 private-bucket deploy); post-CWA-59 the same un-moved key is unreadable to every anon/authenticated application caller too (service-role access still reaches it — that is what this script uses), which is what makes skipping this script a user-visible outage rather than a deferred cleanup. Moving it needs the service role either way | Un-scoped URL-column updates (`profiles.avatar_url`, `family_units.photo_url`, `family_members.avatar_url`) would rewrite another org's rows; a wrong org prefix would move objects *into* a tenant they do not belong to | The org id **is** operator input — legacy keys carry no org marker, so nothing in the data can identify the tenant and `--org <uuid>` is how it is named. What is guaranteed is that the value is never trusted as given: it must parse as a UUID and match a real `organizations` row or the script exits before touching anything, and with more than one org present the flag is mandatory rather than defaulted, so the script never guesses a tenant. Every URL update carries `.eq("org_id", orgId)` alongside `.eq("id", …)`. A pre-flight check aborts before any mutation if the app's stored URL base disagrees with this process's `SUPABASE_URL`; destination collisions and un-updated URL rows are collected and force a non-zero exit rather than reading as success. Classification is unit-tested (`scripts/rekeyPlan.test.mjs`) |
| `scripts/encrypt-prayer-requests.mjs` | Converts existing prayer requests to the stored form the app writes: plaintext `body` sealed into `body_ciphertext`, an anonymous row's `author_id` replaced by `author_hash`, and, during a key rotation, text and hashes moved onto the new key, for comments on requests as well. The database cannot do this itself, because the keys live outside it; rerunnable, dry run by default, `--apply` to write | A write keyed on `id` alone could rewrite another church's row; the per-church keys mean a row sealed under the wrong church's key would fail to open there | Iterates the `organizations` rows (or one, `--org <uuid>`, which must parse and match a real row). Every read and write on `prayer_requests`, `prayer_comments` and `profiles` carries `.eq("org_id", orgId)`; each update is also guarded on the value it read and counts a zero-row write as a failure. Prints counts per church only, never request text or anyone's id, and exits non-zero on any row it could not convert. Planning and the guarded write are unit-tested (`lib/prayer/crypto.test.ts`, `lib/prayer/backfill.test.ts`) |
| `scripts/reseal-records-keys.mjs` | Re-seals every church's church records read key (`records_connections.key_ciphertext`) and write key (`records_intake_settings.key_ciphertext`) under the current `RECORDS_KEY_SECRET` after a rotation. The secrets live outside the database, so no migration can; dry run by default, `--apply` to write, rerunnable | An update keyed without `org_id` could overwrite another church's key; a key re-sealed for the wrong church fails to open there | Iterates the `organizations` rows. Every read and update on `records_connections` and `records_intake_settings` carries `.eq("org_id", <that row's id>)` (`lib/integrations/records/reseal.ts`), and each update is also guarded on the ciphertext it read and counts a zero-row write. Each key stays bound to its church and sealing label. Prints church id, provider and action only, never a key or its ciphertext, and exits non-zero while any key is unopenable, unread or not written. Unit-tested against a stubbed client (`lib/integrations/records/reseal.test.ts`) |
