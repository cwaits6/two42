# Tenancy Model

Phase 2 of the multi-tenancy rearchitecture (CWA-9 /
[#211](https://github.com/cwaits6/two42/issues/211), epic #209–#214) made
`org_id` the **database-enforced** tenant boundary. This document describes
the invariant, the pieces that enforce it, and the contracts later phases
must not break.

## The invariant

> A member of org A cannot read, write, reference, or infer any row
> belonging to org B — through a table, a view, a `SECURITY DEFINER`
> helper, a foreign key, or a signup.

Isolation is a property of the schema, not of application discipline. It is
proven continuously by `supabase/tests/tenancy_leak_suite.sql` against two
fully-seeded orgs, with per-table fixture-completeness assertions so a green
run can never be vacuous.

## Org resolution — the two helpers

| Helper | Resolves | From |
|---|---|---|
| `app_current_org_id()` | the calling principal's org | the caller's own `profiles.org_id` — server-owned state only |
| `app_request_org_id()` | the org a request is *about* | the principal's org, the same as `app_current_org_id()`; NULL for anonymous callers. Kept as the policy-facing name every isolation policy cites |

Rules that make these safe:

- Both are `STABLE`, `SECURITY DEFINER`, `set search_path = ''`. Every call
  site wraps them as `(select public.app_…())` so the planner evaluates
  them once per statement (InitPlan), not per row.
- **Fail-closed by construction.** No principal ⇒ NULL ⇒ `org_id = NULL`
  is not TRUE ⇒ rows filtered on read, rejected on write. There is no "no
  org means everything" branch anywhere, and no header can name an org.
- **Anonymous entry points are token rows.** Nothing anonymous resolves an
  org through the helpers: `/setup-account` (the `access_requests.signup_token`
  row, or for a member without an account the `member_account_requests` row
  found by the hash of the token), `/join/family/[token]` (the `family_invites` row), `/serving/go`
  (the HMAC-validated `teams` row) and `/join/[token]` (the `group_invites`
  row) each read their row on the service client under an `// org-anchor:`
  marker, fail closed on a lookup error and on no row, and scope everything
  after it to that row's `org_id`.
  The link that stops serving emails for a member without an account also
  lands on `/serving/go`: its HMAC-validated token names the profile and its
  org, and the read and the write each filter `profiles` on both.
- **Deliberately no GUC override.** Any role can `set_config()` an
  arbitrary GUC; a trusted service-role override, if ever needed, belongs
  to Phase 3 and must be gated on `auth.role() = 'service_role'`.
- **The app serves one canonical host, and the host never names an org.**
  `lib/supabase/middleware.ts` runs a single expected-host check
  (`isExpectedHost()` in `lib/org.ts`) before any client is built: the
  `NEXT_PUBLIC_SITE_URL` host, plus the closed static set a deployment is
  also reached on (`localhost`, `127.0.0.1`, `*.vercel.app`). Any other
  `Host` — an org subdomain, an unrelated domain — gets a 404 with no app
  response at all. There is no host → org mapping anywhere: no subdomain
  classification, no custom-domain registry, no resolver RPC.
- No app Supabase client (server, browser, middleware) sends an org header
  of any kind, and `createClient()` takes no org argument. A session is the
  only thing that resolves an org through the helpers; the pre-login
  surfaces are the token rows above.
- **The phone app's bearer token is the same session.** On a request with
  no auth cookies, `createClient()` (`lib/supabase/server.ts`) forwards an
  `Authorization: Bearer <Supabase access token>` header, but only after
  `auth.getUser(token)` accepts it; an unknown, expired or signed-out token
  builds an anonymous client, so the route's own sign-in check refuses it.
  A token the Auth server failed to check is refused the same way (and
  logged), so a 401 alone does not show the session has ended; a client
  refreshes its session before treating it as signed out.
  The token is the member's own JWT, so it resolves the same `auth.uid()`
  and org as their cookie session and every route's org checks apply
  unchanged. Cookies win when a request sends both. The proxy lets `/api/*`
  through without a session (each route checks its own), and lets a
  cookie-less request carrying a bearer header through to the prayer-request
  routes under `/g/<id>/prayer/requests`, whose handlers check it through
  `createClient()` the same way; every page still requires the cookie session.
- The app-layer complement is **`resolveRequestOrgId()`** (`lib/org.ts`):
  the single fail-closed helper that resolves a request's org through
  `app_request_org_id()` for a caller that holds a session but no org id of
  its own (`lib/storage/upload.ts`, `lib/email/identity.ts`). It fails closed
  on both failure modes — an RPC error, and an RPC success returning NULL —
  logging each, so its callers refuse the upload or send from the platform
  address instead of falling back to an org.

Also, `org_id` on every org-owned table is `NOT NULL DEFAULT
app_current_org_id()`: a write with no session and no explicit org violates
NOT NULL instead of landing in the wrong tenant.

## The restrictive isolation floor

Every org-owned table carries exactly one policy:

```sql
create policy "org isolation" on public.<table>
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));
```

Postgres ANDs restrictive policies with the OR-combined permissive ones, so
isolation holds even if a permissive policy — today's or a future one —
forgets its org predicate. `WITH CHECK` also blocks re-tagging a row's
`org_id`. `organizations` (the tenant root, no `org_id`) carries the same
restrictive floor with row visibility restricted by
`id = (select public.app_request_org_id())` — its own row *is* the org, so
the primary key stands in for `org_id`. Since Phase 3
(`20260801000002_org_branding_backfill.sql`) it also carries a permissive
SELECT policy, `"Org readable within request org"`, granted to `anon` and
`authenticated` and repeating the same predicate rather than a bare `true`.
Postgres RLS grants nothing without a permissive policy, so before that
migration the table was readable by no PostgREST caller in the seeded org at
all and the app silently served env-var branding. It is the table's only
permissive SELECT policy.

The permissive policies are additionally rewritten as
`ORG AND (role arms)` — org predicate factored out front exactly once — for
readability and per-org semantics. No `USING (true)` remains on any
org-owned table; the former blanket-public reads (page content, lectures,
series, calendars) are org-resolved anon reads now.

**There is deliberately no platform-admin escape hatch** in the restrictive
predicate. The Phase 4 cross-org path exists now (`/platform`, CWA-11
stream 1), and it is **service-role in the app layer, not a widened
policy**: every surface gates on `getPlatformAdmin()` /
`requirePlatformAdmin()` (`lib/platform/access.ts`, resolved through the
cookie-bound request client, fail-closed on RPC error) and then reads
`organizations` — the tenant root — via `createServiceClient()`, filtering
the one org-owned table it touches (`access_requests`) on the target
`org_id` explicitly. `supabase/tests/platform_org_lifecycle_suite.sql`
carries its tests. Adding `or is_platform_admin()` to the restrictive
predicate would put a cross-tenant `OR` arm on every org-owned table
forever; do not. Service-role and `postgres` bypass RLS entirely
(`BYPASSRLS`); that surface is inventoried in
[`service-role-inventory.md`](service-role-inventory.md).

## Composite foreign keys

Every FK whose parent is an org-owned table is composite:
`(fk_col, org_id) references parent (id, org_id)` — a child row can never
reference a parent in another org, structurally. `ON DELETE SET NULL`
relations use PG ≥ 15's column-list form `set null (<col>)` so `org_id`
(NOT NULL) survives the parent's deletion. There are fifteen such
relations; the pgTAP FK suite proves the runtime behavior for the seven
capability/entity ones, and the schema lint structurally asserts — for
every FK, current and future — that a `SET NULL` action on an
`org_id`-carrying FK names a column list excluding `org_id`, so dropping
the column list on any of them fails CI. FKs referencing `auth.users`
cannot be composite (no `org_id` there).

## Group model — the first within-org boundary

The org exists to hold people; everything members do together belongs to a
**group**. Four layers, one permission role per layer above "member":

| Layer | Table(s) | Holds | Role |
|---|---|---|---|
| Org | `organizations`, `profiles`, households | people, membership approval, branding, the giving setting | org admin |
| Group (a class or small group) | `groups`, `group_members`, `group_settings`, `group_member_permissions` and every content table | the content layer: calendar, announcements, lectures, about, prayer, giving, serving, roster | leader (`group_members.role = 'leader'`), and permissions a leader gives members (`group_member_permissions`, asked through `has_group_permission()`) |
| Team (inside one group) | `teams`, `team_members` | serving signups, reminders, `serving_team_settings` | team lead (`team_members.is_leader`) |
| Label (inside one group) | `group_labels`, `group_member_labels` | a filter tag on a group membership | none — labels are attributes |

`teams` is the renamed `member_groups` and `team_members` the renamed
`profile_groups` (`team_members.group_id` → `team_id`); every team carries a
required `(group_id, org_id)` composite FK into `groups`. The serving tables'
team columns (`serving_signups`, `serving_broadcasts`,
`serving_team_settings`) are named `team_id`, so `group_id` means a group
everywhere it appears. Groups stay one level deep — no sub-groups, no
sub-orgs.

**Membership-based RLS.** The org isolation floor above is unchanged; the
group tables add the first predicate that narrows visibility *within* an
org. Every permissive policy on the four group tables composes as
`ORG AND (arms)`:

- read: `org_id = (select app_request_org_id()) and (is_admin() or
  is_group_member(group_id))` — plus an own-rows arm on `group_members`
  (`profile_id = auth.uid()`) so a member can resolve their own memberships
  before any group context exists;
- write: `org_id = (select app_request_org_id()) and (is_admin() or
  is_group_leader(group_id))`, plus a `has_group_permission()` arm where a part
  of the job reaches a table: `members` inserts and deletes `group_members`
  rows whose `role = 'member'` (changing a role stays with leaders and org
  admins) and writes the labels, `teams` writes `teams`, and `team_members`
  goes through `can_change_team_members()`; group *deletion* is org-admin only, and
  creation goes through `group_create()` under the org's
  `group_creation_policy` (see "Group creation" below) — the "Admins can
  insert groups" policy stays but nothing in the app uses it.

`is_group_member(_group_id)` and `is_group_leader(_group_id)` read
`group_members` for `auth.uid()` **only** — the argument names the group,
never the principal — and carry `org_id = app_current_org_id()` so a
membership row in another org never counts. Both, and `is_team_lead()`, also
require the caller's profile to be non-pending, so a person moved back to
pending keeps their rows but loses group access until approved again. They are `SECURITY DEFINER`,
`set search_path = ''`, EXECUTE granted to `authenticated` and revoked from
`anon`. They take a row-dependent argument, so unlike the zero-argument
helpers they cannot be InitPlan-hoisted and are called bare in policy
expressions. `is_team_lead(_team_id)` is the former `is_group_leader` (which
read `profile_groups.is_leader`, i.e. had team semantics); the seven serving
policies and `serving_signup_create()` call it under the new name.

`group_member_labels` is same-group by construction: both of its FKs are
three-column — `(group_member_id, group_id, org_id)` into `group_members`
and `(label_id, group_id, org_id)` into `group_labels` — so a label can only
ever be attached to a membership of the group that defines it, before RLS
is consulted. Labels are written only through the cookie-bound client under
these policies (Group settings › Labels and the roster's Edit and Select
modes); no service-role or `SECURITY DEFINER` path touches them, so the
service-role inventory carries no entry for them.

### Group visibility

Every content table carries `group_id uuid not null` with a composite
`(group_id, org_id)` FK into `groups`: `events`, `event_calendars`,
`announcements`, `lectures`, `lecture_series`, `about_page` (keyed by
`group_id`, one row per group), `class_teachers`, `prayer_requests`,
`prayer_responses`, `giving_funds`, `giving_fund_methods` and
`group_settings`. The column has **no DEFAULT**:
there is no fail-closed group resolver the way `app_current_org_id()` is one
for the org, so NOT NULL is the guard — a write path that forgets the group
fails with `23502` rather than landing in a wrong group.

`prayer_comments` is the exception: it has no `group_id` and reaches its group
only through `(request_id, org_id)` into `prayer_requests`. Its read policy
requires the request to be readable, so a request-client read follows the
request's group and audience; a read for one group still filters the request's
group, as `readCommentRows()` in `lib/prayer/commentThread.ts` does with
`prayer_requests!inner(group_id)` and `.eq("prayer_requests.group_id", …)`.
The one service-key read, of private comments the database can't judge, is
filtered on the org and on request ids the request client already returned
(`readHashOnlyPrivateComments()`).

`announcement_reactions` and `announcement_comments` have no `group_id`
either: each reaches its group through `(announcement_id, org_id)` into
`announcements`. Every client policy on them requires the announcement to be
readable (an `exists` that runs under the caller's row security), so reading
and adding follow the announcement's own read policy: its group's members
once it is published, and before that only whoever holds the announcements
permission. A person changes only their own rows, and a comment is also
deleted by whoever holds the announcements permission in the announcement's
group. Clients write them directly with the request client; the column
grants leave `org_id`, the person and the times to the database. No
service-role path in the app reads or writes them except the account export
(`lib/account/export.ts`). `announcement_comment_push_sends` is service key
only. Pinned by `supabase/tests/announcement_responses_suite.sql`.

### Group permissions

A leader can give a member any of eight permissions in a group
(`group_member_permissions`: `members`, `calendar`, `announcements`, `lessons`,
`teams`, `supper_club`, `prayer`, `giving`). `has_group_permission(group_id,
permission)` is the only reader of that table that decides access: it is true for
a leader of the group and for a member holding the permission, and every policy,
definer function and app check that guards a part of the job asks it (the app
through `my_group_permissions()`). A leader can also give a team permissions
(`team_permissions`, `20261228000000_team_permissions.sql`): the same function
counts them for every member with a seat on the team who is not pending, on top of
their own, and no policy changed for it. Role names ("Event planner") are app
shortcuts that tick permissions and are never stored or keyed on.

An event's hosts are the one arm outside the permissions. The person who made an
event (the root row's `created_by`) edits it, deletes it and changes its co-hosts
without `calendar`, and a co-host (`event_hosts`) edits it, and both
cancel and restore it (`event_cancel()`, `event_restore()`), both only while they
are in the group. `can_manage_event()` and `can_delete_event()` hold the rule for
the `events` write policies, `event_hosts` and the event-image policies, and
`events_identity_guard()` stops a host from changing who made the event.
`events.show_maker_as_host` only takes the maker out of "Hosted by": neither
function reads it, and `events_maker_shown_guard()` lets only the maker change it.
`event_hosts` rows hang off the root row only, and its foreign key to
`group_members` keeps a co-host inside the event's group and drops the row when
they leave. Adding an event still needs `calendar`.

Leader-only, through policies that still ask `is_group_leader()`: changing a
membership's `role` (the `group_members` UPDATE policy), giving or taking
permissions, `group_settings` (which holds the prayer team switch), `groups`,
`about_page` and `class_teachers`. The `members` permission inserts and deletes
`role = 'member'` rows only. A trigger, `group_members_keep_a_leader()`,
refuses removing or demoting a group's last leader for everyone (`GL001`),
except in a cascade from deleting the group, the person or the church.

A group's prayer team is `group_settings.prayer_team_id`. A request with
`audience = 'prayer_team'` is readable only by its poster and the members of
`prayer_team_id` while that team is the group's prayer team
(`is_prayer_team_member()`): no leader, permission or church admin arm. Its
comments and praying count follow through the policies that require the
request to be readable. `can_change_team_members()` keeps the prayer team's
roster with a group leader and, for non-leads, the team's lead. It keeps the
roster of a team that carries permissions with a group leader alone, and
`team_permissions` is written only by a group leader, so the `teams`
permission cannot hand out permissions through a team; a trigger
(`teams_permission_team_guard()`, `TP001`) keeps it from deleting such a team.

The permissive arms compose on the org floor as:

- read: `org_id = (select app_request_org_id()) and
  is_group_member(group_id)` — published announcements for members, drafts
  for the announcements permission; a whole-group prayer request is readable by
  every member of its group and a prayer-team one by its poster and the team,
  except `author_id`, which no client role can read: `prayer_wall` reaches it
  only through `prayer_request_visible_author()` and, for someone hidden from
  the directory who posted by name, `prayer_request_hidden_author()`, which
  fills `hidden_author_id` apart from the name columns. Its text is stored sealed,
  and an anonymous request stores no author, only a keyed hash, so the server
  opens the text and recognises the author
  ([`prayer-encryption.md`](prayer-encryption.md));
- write: `org_id = (select app_request_org_id()) and
  has_group_permission(group_id, <permission>)`, or the existing author rule
  (`prayer_responses`) or steward rule (`giving_funds`,
  `giving_fund_methods` through `giving_can_manage_fund()`, which now reads
  the fund's group). A fund with no recipient or `needs_review` set is the
  exception to the member read: its row and its methods are readable only by
  the giving permission in the group and its recipient, so a paused fund's handles stay off
  Give at the database (`20261115000000_fund_recipients_in_group.sql`).
  `prayer_requests` is the exception to the write arm: no client role writes
  it; the prayer request routes write it on the service client after sealing
  the text. `prayer_comments` grants clients SELECT only, through a policy
  that requires the request to be readable; the comment routes write it on the
  service client after reading the request with the request client, and the
  prayer page reads on the service key only the private comments whose readers
  are known by hash alone, on requests the request client returned.

**Org admins are not implicit members.** `is_admin()` appears in no content
policy: an org admin reads a
group's content only as a member of it and edits it only by holding the
group's permission for that content (its leaders always do).
The admin arm survives on `groups`, `group_members`, `group_labels`,
`group_member_labels`, `teams` and `team_members` only — the people layer.
Org admins manage people from Admin; the only UI for teams and labels is
Group settings, whose Teams section the holders of the group's `teams`
permission reach and whose labels the holders of its `members` permission reach
(its leaders always).

**`content_editor` is retired.** `profiles_role_check` allows only `pending`,
`member` and `admin`; the rows that held `content_editor` were moved to
`member`, and `is_content_editor()` is gone. No policy, function or view
names the value (`retired_content_editor_suite.sql`). `toUserRole()` in
`lib/roles.ts` still maps a stored `content_editor` to `member`; that entry
can go once this migration is live, since no row can hold the value after it.

Rows that reach a group through a parent do so under the caller's own RLS
rather than carrying a column: `rsvps` through `exists (select 1 from
events e where e.id = rsvps.event_id)`, so a member RSVPs only to events they
can see (another person's `rsvps` row is written only by `rsvp_set_for()`, for
the caller's own household). Reading one asks more: the one select policy gives
a person their own answers, those of `my_household_profile_ids()`, everyone's to
whoever `can_manage_event()`, and other people's Going and Maybe while
`events.show_attendee_list` is on. Another household's Can't go reaches only a
host. With the setting off a member gets numbers from `event_reply_counts()`
(`20261231120000_event_attendee_list.sql`,
`supabase/tests/event_attendee_list_suite.sql`). Likewise
`event_answer_counts` through the same `events` hop and, narrower than
`rsvps`, only the caller's own household's set, or their own with no household.
A host reads no other household's row, because it names the household and so
would say whose a hidden person is: `event_attendee_counts()` hands a host the
sets, naming no household a hidden person is in. Everyone who can see the event
gets the date's totals from `event_head_count_totals()`, which gives the
childcare number to those who `can_manage_event()` alone.
On a date with a spot limit, an answer that waits is an ordinary `rsvps` row
under that same policy, so with the setting off a member reads none but their
own household's. `my_waiting_positions()` gives them their household's numbers
and `event_spots()` the spots taken and the size of the list, never a name
(`20261231180000_event_spots.sql`, `supabase/tests/event_spots_suite.sql`).
`waiting_order` is written by triggers alone: what a client sends is ignored.
What people say with an answer is narrower still
(`20261231140000_event_questions_and_notes.sql`,
`supabase/tests/event_questions_suite.sql`): `event_answer_notes`,
`event_short_answers`, `event_answer_food_needs` and `event_choice_answers`
are read by the person the row is under and whoever `can_manage_event()`, never
by the rest of a household or by a church admin outside the group. Clients
write none of the four: `rsvp_answer_set()` does. `event_others_choices`
follows its `event_answer_counts` row, so the household alone reads it and a
host goes through `event_attendee_choices()`. An answer for every date of a
repeating event (`20261231190000_event_every_date_answers.sql`,
`supabase/tests/event_every_date_suite.sql`) keeps the same boundaries on its own
tables: `event_series_answers` is read as `rsvps` is, except that another
household's Going shows only while `events.show_attendee_list` is on and there
is no Maybe; `event_series_counts` and `event_series_others_choices` by the
household alone; and `event_series_notes`, `event_series_short_answers`,
`event_series_food_needs`, `event_series_choice_answers` and
`event_series_written_for` by the person the row is under and whoever
`can_manage_event()`. Clients write none of them: `rsvp_set_every_date()` does,
for the caller's own household. `event_questions` and
`event_question_choices` are read by everyone who can see the event and written
by its hosts. `event_removals`
(`20261231230000_event_cancel_restore.sql`,
`supabase/tests/event_cancel_restore_suite.sql`) holds the cancelled events a
person took off their own calendar. Only that person reads their rows: not the
event's hosts, a leader or a church admin. Clients write none:
`event_remove_from_calendar()` adds one and `event_restore()` ends them.

`event_notices`, `event_notice_dates` and `event_notice_readers`
(`20270101020000_event_change_notices.sql`,
`supabase/tests/event_change_notices_suite.sql`) hold a host's note about a
change, a cancel or a restore, and who was told it. **No client reads or writes
them**: a policy cannot say "told" without showing who else was. `event_notes()`
gives a note only to a person who was told it and is still an active member of
the group, not to the host who wrote it, a leader or a church admin, and
`event_act()` gives the host who acts no name, number or reason. The people come
from the answers on the event's own rows, never from the request.

`events` has a second restrictive policy, `"Older apps don't see cancelled
events"`. A request reads a row of an event cancelled as a whole only when it
sends `x-two42-cancelled-events: 1`, because an app version that doesn't know the
mark would show the event as on. **It is not an access rule**: anyone can send
the header, and the isolation floor and the group rule still decide who reads an
event. Nothing may rely on it to hide a cancelled event from a person.

The rest go through a parent too:
`serving_broadcasts` through `exists (select 1 from teams t where t.id
= <row>.team_id and t.org_id = <row>.org_id and is_group_member(t.group_id))`
— one FK hop, the shape `team_members` writes already used.

A team's serving dates are not the whole group's to read
(`20270101140000_team_join_requests.sql`). `serving_team_settings` and
`serving_signups` are read through `sees_team_dates(team_id)`: the caller is on
the team and not pending, or holds the group's `teams` permission (its leaders
always). There is no church admin arm, and nothing depends on whether sign-ups
are on. `serving_signups` has one more arm, a date the caller is listed on
(`is_serving_signup_attendee(id)`) while they are a member of the team's group,
so a person taken off a team still finds their own date on Home and in their
calendar. `serving_signup_attendees` follows the sign-up it belongs to. The
settings row is hidden with the dates because an installed app builds its list
of dates from that row. A client that needs to know whether sign-ups are on asks
`serving_team_access(_group_id)`. `serving_dates_visibility_suite.sql` pins who
is given what, with the reads an installed app makes; `e2e/team-join-requests.spec.ts`
asserts the rendered consequence.

The team-lead
arms (`is_team_lead(team_id)`) stay beside the arms for holders of the
group's `teams` permission (its leaders always), and `serving_signup_create()`
re-checks the same three arms before delegating.
Those arms are sound only because a team member is always a member of the
team's group: `team_members_require_group_membership` refuses any other
row (including an org admin enrolling themselves through the admin arm),
and `group_members_leave_teams` removes a departing member from the group's
teams, so no serving row stays reachable through a membership that no
longer exists.

Deleting a `serving_signups` row has no plain team-member arm: it is open to
the team lead, holders of the group's `teams` permission (its leaders always),
whoever signed up and anyone listed on the date,
the last through `is_serving_signup_attendee(id)`, a row-dependent definer
helper called bare, because a direct read of the attendee table from that
policy recurses (42P17). The triggers above remove `team_members` rows, not
`created_by` or attendee rows, so those two arms stay true for someone who has
left the group. The group-member select policy is what stops them: Postgres
applies it to any delete that reads a column, and `safeupdate` on the
`authenticator` role refuses the one shape that reads none, a delete with no
`WHERE`, through the API.

Where both sides of a parent→child FK carry `group_id`, the FK is
three-column — `events.calendar_id`, `events.series_id`,
`lectures.series_id`, `prayer_responses.request_id`, `giving_fund_methods.fund_id` — so a member
of two groups cannot file a child under group B for a group A parent; the
`on delete set null (<col>)` column-list form keeps `org_id` and `group_id`
intact on a parent delete. `about_page` is keyed by `group_id` and
`class_teachers` is unique on `(group_id, profile_id)`, so the same person
may lead in two groups.

**One calendar per group.** The group is the calendar: `event_calendars`
carries `group_id`, the backfill folded every pre-existing calendar of an
org into its group's single calendar (events re-pointed, extra rows
deleted, counts asserted), and the app resolves "the group's calendar" as
the earliest row by `created_at` (`getGroupCalendar()` /
`ensureGroupCalendar()` in `lib/groups/calendar.ts`). The calendar's color
is the group's color: six-digit hex at the column (`event_calendars_color_hex`,
default Clay `#B85C38`), re-checked by `HEX` in the membership loader before
it reaches CSS, and validated on the write path by `validateGroupColor()`
for 4.5:1 against white or Espresso text — the chip text color follows.

**`group_settings`** holds the per-group serving link mode, what a shared
calendar event shows, event reminders, and the Supper club switch with the
leader's **About hosting** text, which the group's members read and only its
leaders write (one row per group, created on first save). The org-level `site_settings` keys it replaced, plus
`prayer_calendar_id` and `directory_app_url`, were deleted; `site_settings`
keeps only the `giving_manage_mode` key. The anonymous read arms on `lectures`, `lecture_series`,
`event_calendars` and published `announcements` are gone: `is_group_member()`
is false for anon by construction, and the middleware already sends those
paths to login.

The backfill ran once, as `group_content_backfill()` (plain `plpgsql`, no
client grant), inside that migration; the function was later dropped with
the call fields it moved. `supabase/tests/group_scope_suite.sql` proves the
boundary against fixture groups in CI. Ungrouped rows went to the org's
oldest group: production had exactly one group per org, and a local stack
seeded with several kept its pre-existing content under the first one.

**The one-group backfill.** The migration gives every existing org one
group named from `branding.display_name` (fallback: the org name), enrols
every profile with `role <> 'pending'`, makes every org admin a leader, and
attaches every existing team to it — with before/after row-count
assertions that abort the migration on any mismatch. The logic lives in
`group_model_backfill()` (plain `plpgsql`, idempotent, no client grant) so
`supabase/tests/group_model_suite.sql` can prove it against fixture orgs in
CI, where migrations run against an empty database.

### Role changes

`role_changes` (`20261226000000_invite_control_and_role_changes.sql`) records
each time someone becomes or stops being a group leader, gains or loses a
permission, joins or leaves a group's prayer team, or starts or stops getting
permissions from a team, and each time a team is given or loses a permission,
with who did it and when. It is org-owned like every other table: `org_id` defaults to
`app_current_org_id()`, the restrictive floor applies, and its `group_id`,
`profile_id` and `actor_id` foreign keys are composite. One permissive policy
lets church admins of the org read it; no client can write it. Triggers on
`group_members`, `group_member_permissions`, `team_permissions`,
`team_members`, `teams` and `group_settings` are its only writers and take the org from the changed row
(see "Role-change record" in
[`service-role-inventory.md`](service-role-inventory.md)).
`supabase/tests/role_changes_suite.sql` and
`supabase/tests/team_permissions_suite.sql` pin what is recorded and who reads it.

### Directory visibility

The people layer has its own within-org boundary
(`20261018000000_directory_visibility.sql`): a member reads another
member's profile when they share at least one group, or when the org admin
has opened the directory to the whole organization. The setting is a typed
column, `organizations.directory_visibility text not null default
'shared_groups' check (in ('shared_groups', 'org'))`, because RLS reads
it — it is a security boundary, not a preference, and a `site_settings` key
would not be one.

The three SELECT policies keep their names and their `ORG AND (arms)`
shape. `profiles` ("Profiles are visible per access rules"): self, org
admin, own household (`is_member()`-gated, as before), or the directory
arm — `is_member() and is_unlisted = false and role in (member, admin)` **and**
`(org_directory_visible() or shares_group_with(id))`. `family_units`
("Members can view family units"): org admin, own household (`is_member()`-gated,
so a pending account linked by a family-invite claim still reads neither table),
or `is_member() and (org_directory_visible() or
shares_group_with_household(<family id>))` for a household not in
`unlisted_household_ids()`, the households whose members with an account have
all left the directory (a pending account neither keeps nor hides one, and nor
does a member without an account unless nobody in the household has one). That rule is stated once, in
`household_visible(family_id, is_admin, is_member, own_family_id, directory_open, hidden_family_ids)`
(`20261130000000_household_hidden_when_all_unlisted.sql`): the policy passes it the
viewer's facts, each wrapped `(select ...)`, and so does
`family_directory_people()`, which passes its one household's own hidden test
instead of `unlisted_household_ids()` because `families_directory_full` calls it
once per household. The own-household arm comes before the hidden
test, so someone who left the directory still reads their own household. It is `SECURITY INVOKER` with no `SET` clause and
no subquery, so Postgres inlines it into the policy instead of calling it per
row; `supabase/tests/household_rules_suite.sql` proves the policy and the
function agree for each kind of viewer, and
`supabase/tests/household_unlisted_suite.sql` proves the hidden-household arm.
A hidden person's `profiles` row stays closed to their group, but their name and
photo do not, because hiding from the directory keeps a person's details
private, not that they are in the group. One rule decides who sees them,
`named_group_members()` (`20261231150000_hidden_people_in_groups.sql`): the two
share a group in the caller's own org and neither is pending. No client role can
call it. `hidden_group_people()` gives the caller those people's names, photos,
whether they have an account, and only the groups the two share;
`event_group_people()` gives the names on one event. `profiles`,
`profiles_directory` and the name columns of `prayer_wall` still return nothing
of a hidden person, so an installed app version, which would draw such a row as
a full page, is never sent one. The app layer therefore fills in a person it
could not read (`lib/people/hiddenPeople.ts`), and the directory adds hidden
people as rows of a name and photo chosen by the setting, so a church admin or
someone in the household, who can read the whole profile, gets the same page.
`supabase/tests/hidden_group_people_suite.sql` proves who is and isn't released,
and `e2e/hidden-people-in-groups.spec.ts` what a member then sees.
The printed contact list never names a hidden person, and it must not show
one in a household photo either. What a member can read does not say whether a
household holds someone they cannot see, so `household_people_counts()`
(`20270101110000_household_people_counts.sql`) returns, for households the
caller can already read by the `family_units` policy's own test, how many
profiles each one has: a number and nothing else. The list prints a household's
photo only when that number equals the household's people on the list
(`lib/directory/print/contactList.ts`). The count is a second read, so the route
then reads those people's households again and withholds the photo if one has
left.
`supabase/tests/household_people_counts_suite.sql` proves what it counts and
who it answers.
A team's page has the same problem when it asks about a spouse: the household
may hold a third Primary or Spouse the viewer can't see.
`team_couple_households()` (`20270101150000_household_relationships.sql`)
returns, to someone who may add people to the team, the ids of the group's
households with exactly two such people, and only households with one the
caller can already read. It gives no name and no count.
`supabase/tests/team_couple_households_suite.sql` proves both.
Printed name cards do include hidden people, through `hidden_group_people()` on
the member's own access. The name-cards route reads names and photos only, never
a household, and answers with each person's name, initials, photo link and which
of the chosen groups they are in, with no mark of who is hidden. Hidden people
are added in that route alone, so the contact list and "Save everyone" never
receive them. `e2e/name-cards.spec.ts` proves both, and that a group the member
is not in is refused.
Member since and Joined two42 follow the group, not the directory scope
(`20270101080000_member_since.sql`). `group_member_since` and `account_dates`
are closed to every client role. `group_member_dates()` returns one group's
dates to that group's members only, never to a church admin outside it, leaves
out pending and hidden people, and adds who set a date and the month and year
of the account for the group's leaders alone. `member_since_save()` lets a
person set their own date and a leader set anyone's in their group who is not
hidden. `profiles.created_at` used to carry the account's day to anyone who
could read the profile; every row now holds null.
`supabase/tests/member_since_suite.sql` proves each rule and
`e2e/member-since.spec.ts` what a member and a leader then see.
The three directory views are `security_invoker` and narrow with the base
tables. `families_directory_full` also leaves out every household in
`unlisted_household_ids()` for every viewer, church admins and its own people
included, as `profiles_directory` leaves out an unlisted person; church admin
reads `family_units`.

`family_members` ("Members can view family members") is narrower
(`20261112000000_children_directory.sql`): org admin or own household only, so
another member can't read a stored column the directory doesn't show.
`families_directory_full.family_members_list` reads people through
`family_directory_people(_family_id)`, a `SECURITY DEFINER` function that
gates on `household_visible()`, the policy's own rule, and returns only what
the directory uses: no `birth_year` for anyone, and a child without an account
(`relationship = 'child'` with no `claimed_profile_id` and not `listed_as_adult`,
which a church admin's invite sets) under their preferred name
alone when they have one. `is_child_without_account()` is the one SQL statement
of that rule, read by this function, the `family_members` and
`family_invites` triggers, and the `family_members_retire_child_details()`
cleanup; `isChildWithoutAccount()` in `lib/household.ts` is
the app's, and `lib/household.test.ts` checks both against one case table. No view reads the table directly.

The helpers are `SECURITY DEFINER`, `STABLE`, `set search_path = ''`,
EXECUTE revoked from `anon` and granted to `authenticated`:

- `org_directory_visible()` — the caller's own org row
  (`id = app_current_org_id()`) has `directory_visibility = 'org'`. Zero
  arguments, so policies wrap it `(select ...)` and it is an InitPlan.
- `shares_group_with(_profile_id)` — one self-join on `group_members`:
  a row for `auth.uid()` and a row for the given profile in the same group,
  both carrying `org_id = app_current_org_id()`.
- `shares_group_with_household(_family_id)` — the same, for any profile
  whose `family_id` is the given household.
- `unlisted_household_ids()` — the ids of the caller's org's households
  (`org_id = app_current_org_id()`) with at least one `member` or `admin`
  profile, every one of them with an account `is_unlisted`; where none has an
  account (`has_login = false`), every one of them at all. Zero arguments and an array result,
  so the `family_units` policy and `families_directory_full` each evaluate it
  once per statement as an InitPlan; `household_visible()` takes it as an
  argument and stays inlinable. `family_directory_people()` states the same
  test for its one household over `profiles_family_id_idx`.

Like `is_group_member()`, `shares_group_with()` is called bare in the
`profiles` policy. `shares_group_with_household()` appears in no policy: it is
reached only through `household_visible()`, whose `(select …)` wrapper in the
`family_units` policy is a per-row SubPlan, not an InitPlan; the four viewer
facts passed to it are the InitPlans.
The caller is always `auth.uid()`; the argument names the other person or
household, never the principal.

**A one-group org sees no change.** The group-model backfill enrolled every
approved member of such an org into its one group, so `shares_group_with()`
is true for every pair of approved members and the directory arm reduces
to the old one. To keep that true for members approved later,
`handle_new_user()` enrols a non-pending signup into the org's group when
the org has exactly one (`role = 'member'`); with zero or several groups it
enrols nobody. A household-invite signup comes through an approved access
request, so it is enrolled like any other; `/api/auth/setup-account` then
links the household, which does not enrol.

**Consequences stated on purpose.** A household visible through a shared
group lists only the profiles the viewer may read, so a spouse who is in
no shared group is absent from that household's card. Linking a household
member by search (`app/api/household/search-members/route.ts`) finds only
people the viewer may read, and is whole-org again under `'org'`. A fund's
pickers (`loadFundFormData()` in `lib/giving/server.ts`) don't follow this
setting: they read `group_members` for the fund's group and offer the people
who aren't pending and have an account, under every setting and for a church
admin too, with hidden people named through `hidden_group_people()`.
`giving_fund_recipients_guard()` holds the group and not-pending line against a
direct write. `family_invites` is readable by a
church admin and the invite's own household only
(`20261112000000_children_directory.sql`): its row holds an email and a bearer
token.

**The write path.** `organizations` had Supabase's default table-level
UPDATE grant and no permissive write policy. The migration revokes that
grant from `anon` and `authenticated`, grants `update
(directory_visibility)` and `select (directory_visibility)` to
`authenticated` only, and adds the one permissive UPDATE policy — "Admins
can set org settings", whole-row `id = app_request_org_id() and
is_admin()` (created as "Admins can set directory visibility" and renamed
when `group_creation_policy` joined it). The column grants, not the policy,
are what keep an org admin away from `name`, `status` and
`custom_email_domain_enabled`; `branding_rls_suite.sql` pins both halves
and `directory_visibility_suite.sql` pins the read matrix, the helper
truth table, the signup enrolment rule and the admin-only write.

### Old prayer requests

`organizations.prayer_request_retention_months integer check (in (6, 12, 24))`
(`20261114000000_expired_data_cleanup.sql`) has the same grants as
`timezone`: `anon` none, `authenticated` column SELECT and UPDATE, with the one
org-settings UPDATE policy confining writes to the org's own admin. NULL keeps
prayer requests and the column has no default, so a church is off until its
admin chooses a period. The `clean-up-expired-data` edge function reads the
value in its own org-filtered query, not on `listActiveOrgs()`: functions deploy
before migrations, and a missing column on that shared select would stop the
reminder jobs for the window. `prayer_retention_suite.sql` pins the matrix.

### Serving reminder record

`serving_reminder_passes` and `serving_reminder_sends`
(`20261116000000_serving_blocks_couples_reminder_time.sql`) record which team
had its reminder pass on which local day and which person's reminder was
claimed and sent. Both carry `org_id` with the fail-closed default, the
restrictive isolation floor, composite foreign keys (to `teams`, to the pass,
and to `profiles`, which cascades when the person is deleted) and **no
permissive policy or client grant**: only the service key reads or writes
them, through `serving_reminder_claim()` and the hourly job's settle updates,
every chain carrying the church's id. The nightly `clean-up-expired-data` job
deletes a church's passes with a `send_date` older than 35 days through
`serving_reminder_passes_prune()`, at most 500 per call, and the sends go
with them. Nothing else holds a person's reminder
history. `pushed_at` on a send (`20270101070000_serving_supper_pushes.sql`) is
set before a push goes out and cleared when the push service refuses it, so a
push whose result is unknown is never sent again. The claim hands out each
person with `email_on` and `push_on`, read from `profiles` and
`notification_choices` under the same `_org_id`, and the job reads phones from
`push_devices` by that church's id, so another church's people and phones
never enter a send. `supper_reminder_sends` has the same column and
`supper_reminder_claim()` the same shape. `serving_reminder_record_suite.sql`
pins the grants, the claim and the cascade.

### The note to a team

`serving_broadcasts.note` (`20270101070000_serving_supper_pushes.sql`) holds
the note a person wrote when they sent a team's open dates, as written, or
null when the send had none or failed for everyone. The table's policies are
unchanged: only the team's lead and a person with the group's `teams`
permission, which every leader holds, select or insert its rows, so they alone
read a send's counts and an older note. Nobody has an update or delete policy;
the route writes the count, and clears the note of a send that failed for
everyone, on
the service client with the church's id from the `teams` row it read under the
caller's own session.

The team's members read the newest note through `serving_team_note(_team_id)`,
a `SECURITY DEFINER` function that is a boundary of its own:

- The church comes from the `teams` row, read with
  `org_id = app_request_org_id()`; no parameter names a church.
- The caller must be a `team_members` row of that team whose profile is not
  pending, or pass `is_team_lead()`, or `has_group_permission(group_id,
  'teams')`. Anyone else gets no row, which is also what a team with no note
  answers, so nobody learns that there is one.
- It returns the note, when it was sent and the sender's name parts, and
  nothing else of the row. The name is null once the sender's account is
  deleted (`sent_by` is `on delete set null (sent_by)`).
- It returns the newest row that has a note, only while
  `serving_team_settings.enabled` is true and through the last of that row's
  `open_dates` on the church's own calendar day (`organizations.timezone`).
- `execute` is revoked from `public` and `anon` and granted to
  `authenticated`.

`serving_team_note_suite.sql` pins who gets a row, when it stops, and that a
team member cannot select `serving_broadcasts`. `e2e/serving-team-note.spec.ts`
asserts the rendered consequence.

### Event reminder record

`event_reminder_passes` and `event_reminder_sends`
(`20261117000000_event_reminder_choices.sql`, widened in
`20261231210000_requests_to_answer.sql`) record which date of which event had
its messages handled, and which person's was claimed and settled. `kind` is in
every key: `reminder` is the pass before the event, `request` the one before a
reply-by date. They are built like the serving pair above: `org_id` with the
fail-closed default, the restrictive isolation floor, composite foreign keys
(to `events`, to the pass, and to `profiles`, both cascading) and **no
permissive policy or client grant**: a row says who has not answered. Only the
service key reads or writes them, through `event_notice_claim()` and the job's
settle updates, every chain carrying the church's id. A pass is keyed by the
event (the series, for any date of a repeating event) and the date's calendar
day in the church's zone. The nightly `clean-up-expired-data` job deletes a
church's passes with an `occurrence_date` older than 35 days through
`event_reminder_passes_prune()`, at most 500 per call, and the sends go with
them. `event_reminder_suite.sql` and `event_requests_suite.sql` pin the
grants, the claim, the cascades and the cut-over.

### Notification choices

`notification_choices` (`20261231210000_requests_to_answer.sql`) holds one row
for each profile: which event notices and announcements the person wants by
push and by email, and, since `20270101070000_serving_supper_pushes.sql`,
serving notices (`push_serving`) and Supper club notices (`push_supper_club`)
by push. Both start on, and the update grant names them with the others. Their
Email choices stay on `profiles` (`email_announcements`, `email_supper_club`),
where installed app versions read and write them. `org_id` has the fail-closed default, the isolation floor is
restrictive, and the composite foreign key to `profiles` cascades. Its only
permissive policies are select and update of the person's own row, and the
update grant names the choices alone, so **no leader or church admin reads or
changes another person's**. It is a table of its own because a group can read
profile rows. Nobody can insert or delete: a definer trigger adds the row with
the profile. While installed app versions still use them,
`profiles.email_event_reminders` and the `event_reminders` and `announcements`
columns of `push_devices` are kept equal to it by triggers, so the email choice
for reminders stays readable to whoever can read the profile row.
`notification_choices_suite.sql` pins all of it.

### Moved-in notices

`event_spot_notices` (`20261231180000_event_spots.sql`) holds one row for each
person moved in from a waiting list and each person to tell. It is built the
same way: `org_id` with the fail-closed default, the restrictive isolation
floor, composite foreign keys to `events` and `profiles` that cascade, and **no
permissive policy or client grant**. `event_fill_spots()` writes it with the
event's own `org_id`; only the service key reads and settles it, through
`event_spot_notices_claim()` and the job's updates, every chain carrying the
church's id.

### Answers told to hosts

`20261231220000_event_answer_notices.sql` adds three tables, each with `org_id`
and its fail-closed default, the restrictive isolation floor and composite
foreign keys that cascade.

- `event_answer_choices` is a host's own choice for one event. Its only
  permissive policy is select of the person's own row, so **no other host, leader
  or church admin reads it**. `event_answer_choice_set()` is the only writer.
- `event_answer_changes` is what each save changed, and `event_answer_tells` which
  host is to hear of it, or was. Both have **no permissive policy or client
  grant**: a row says who answered what, and who was told. The save functions
  write them with the event's own `org_id`; only the service key reads and
  settles them, through the `event_answer_*` functions, each on `_org_id`.

Whether a person is a host is asked of `event_chat_host()`, the same check as
`can_manage_event()` for a named person, when the answer is saved and again when
the notice is sent. The nightly job deletes changes through
`event_answer_changes_prune()`, and the tells go with them: 35 days after their
date, or, for a save for every date, 35 days after the event's last date. One for
every date of an event with no end is kept until the event or the person is
deleted.
`event_answer_notices_suite.sql` pins all of it.

### Invitations to a new event

`20270101060000_event_invitations.sql` adds two tables, each with `org_id` and
its fail-closed default, the restrictive isolation floor and composite foreign
keys that cascade from `events` and `profiles`.

- `event_invitations` is one row for a new event whose group is to be told.
  `added_by` is nulled alone when that person is deleted, so the invitation
  still goes.
- `event_invitation_people` is one row for each person on the list, with how
  the invitation reached them, or why it didn't.

Both have **no permissive policy or client grant**: a row says who was told of
an event, and by which channel, and no member, leader or church admin reads it.
The `events_start_invitation()` trigger is the only writer of the first, with
the new event's own `org_id`; only the service key reads and settles the rest,
through the `event_invitation*` functions, each on `_org_id`. The list is the
event's own group in the event's own church, and a person without an account is
named only to people of their own household, matched on `org_id` as well. The
rows are kept until the event or the person is deleted and go with them.
`notification_choices` gains `push_new_events` and `email_new_events` under
that table's own policies and column grant.
`event_invitations_suite.sql` pins all of it, with a second church's event,
people and household in the fixture.

### Event items

`20270101100000_event_items.sql` adds four tables, each with `org_id` and its
fail-closed default, the restrictive isolation floor and composite foreign keys
that cascade from `events`, `profiles` and `family_units`.

- `event_items` is one line of an event's list; `event_item_dates` is one
  date's own version of an item that is on every date.
- `event_item_signups` is one person, or one household, on one item on one
  date.
- `event_item_notices` is one notice owed to a person a host assigned.

All four have **no permissive policy or client grant**. A sign-up row names a
person or a household whatever the event's "who's coming" setting, so no member
reads the table: `event_items_list()` gives each caller what they may see, and
the other `event_item*` functions are the only writers, each on the event's own
`org_id`. Who can act for a household is `my_household_profile_ids()`, the rule
for answers. Only the service key reads and settles the notices, through the
`event_item_notices_*` functions, each on `_org_id`. `events` gains
`members_add_items`, written only by `event_members_add_items_set()`, and
`notification_choices` gains `push_item_assignments` and
`email_item_assignments` under that table's own policies and column grant.
`event_items_suite.sql` pins all of it, with a second church in the fixture.

### Requests to join a team

`20270101140000_team_join_requests.sql` adds two tables, each with `org_id` and
its fail-closed default, the restrictive isolation floor and composite foreign
keys that cascade from `teams` and `profiles`.

- `team_join_requests` is one person's request to join one team: `pending`
  until it is answered, with at most one pending row for a person and a team
  (a partial unique index). A cancelled request is deleted; an answered one is
  kept until the team, its group or the person is deleted. `answered_by` is
  `on delete set null (answered_by)`, so an answer outlives the account of the
  person who gave it.
- `team_join_notices` is one push, or for an approval one push or email, owed
  about a request. It goes with the request.

`team_join_requests` has one permissive policy, composed as `ORG AND (arms)`: a
person reads their own rows, and the people who can answer read the waiting
rows of their team (`team_requests_readable()`), never those of a pending
person. The column grant leaves out `answered_by`, so no client role reads who
answered, and a read of every column is refused. **No client role writes
either table**: `team_join_request_ask()`, `team_join_request_cancel()` and
`team_join_request_answer()` are the writers, with three triggers: a seat given
on `team_members` by any path approves the request that waits, and leaving the
group or the team moving to another group deletes the waiting request.

Who can answer is one function, `team_request_approvers(_team_id)`, which reads
the church from the `teams` row: the group's leaders; the team's leads unless
the team gives permissions; holders of the `teams` permission unless the team
gives permissions or is the prayer team. A church admin is not in it. The
policy, the answer function and the send job all ask it, the last with no
caller. `teams` gains `join_requests_open`, written through
`team_requests_set()`; the `teams_guard_join_requests` trigger refuses anyone
else, because the table's update policy also admits a church admin.
`notification_choices` gains `push_team_requests` and `email_team_requests`
under that table's own policies and column grant. Only the service key reads
and settles the notices, through the `team_join_notices_*` functions, each on
`_org_id`. `team_join_requests_suite.sql` pins all of it, with a second church
in the fixture.

### Family links

`20270101210000_family_links.sql` adds four tables, each with `org_id` and its
fail-closed default, the restrictive isolation floor and composite foreign keys
that cascade from `profiles`.

- `family_links` is an accepted link, `parent_id` a parent of `child_id`, one
  for two people whichever way round.
- `family_link_requests` is one person's request to another. `reach` says
  whether the person asked sees it: `shown`, `declined`, or `held` when they
  declined or blocked the asker before.
- `family_link_declines` keeps a decline after the asker cancels the request.
- `family_link_notices` is one push or email owed. It goes with its request or
  link.

**No client role reads or writes any of them**, and there is no permissive
policy. A row policy can't hide `reach` from the asker and show the row, and a
person who was declined, or whom the other blocked, must read a request like any
other. So every read is a `SECURITY DEFINER` function that leaves `reach` out,
with the church from the caller's own `profiles` row.

What shows on an entry is `visible_family_links()`: the caller sees both people
in the directory in full, neither is pending, and they aren't in one household.
Who the caller sees is `family_people_seen()`, which repeats the arms of the read
policy on `profiles`; a change to that policy belongs there too. A hidden
person's links therefore reach only that person, their household and church
admins. Seeing one of the two people returns no row, so nothing tells the reader
that there is another. The two people read their own links and requests through
`my_family()`, hidden or not.

`notification_choices` gains `push_family_requests` and `email_family_requests`
under that table's own policies and column grant. Only the service key reads and
settles the notices, through the `family_link_notices_*` functions, each on
`_org_id`. `family_links_suite.sql` and `family_links_visibility_suite.sql` pin
all of it, with a second church in the fixture; the rendered consequence is
`e2e/family-links.spec.ts`.

### A team's page

`20270101160000_team_page.sql` adds two tables, each with `org_id` and its
fail-closed default, the restrictive isolation floor and a composite foreign
key that cascades from `teams`.

- `team_pages` holds a team's About. It is a table and not a column on `teams`
  because a church admin may read and update `teams` rows and gets no right to
  About from that role.
- `team_page_items` holds its links and PDFs, 10 at most. Neither table names
  who added anything, so both outlive the person who did.

Each has one permissive policy: `can_read_team_page(team_id)`, a non-pending
member of the group the team is in now, so a team that moves takes its readers
from its new group. **No client role writes either table**: the functions in
[`service-role-inventory.md`](service-role-inventory.md), "Team page", are the
writers, and none can change a link's address or a PDF's file.

`serving_team_access()` and `serving_menu_groups()` open a team's page, and
Serving in the menu, to everyone in the group while the team has something to
read. That gives nobody the team's dates. `team_page_suite.sql` pins all of it,
with a second church in the fixture, and `e2e/team-page.spec.ts` asserts the
rendered consequence.

### Messages from hosts

`20270101030000_event_host_messages.sql` adds two tables, each with `org_id` and
its fail-closed default, the restrictive isolation floor and composite foreign
keys. **Neither has a permissive policy or a client grant.**

- `event_messages` is what a host sent about one date, its numbers and its
  sender. It goes with its event, and keeps no sender once their account is
  deleted.
- `event_message_readers` is who each message was sent to and what became of it.
  **No host and no church admin reads it**; it only shows a message to the people
  it was sent to and fills their own download. It goes with the message or the
  reader's account.

A host reads their event's messages and numbers through `event_messages_sent()`,
a reader their own through `event_messages_received()`, and both checks are made
again on every read. Both work the same for a cancelled event or date; only a
deleted date shows none. Only the service key reads who to send to, through
`event_message_outbox()` on `_org_id`.
`event_host_messages_suite.sql` pins all of it.

### Usage counts

`usage_counts` (`20261126000000_usage_counts.sql`) holds one running total per
church, UTC day, kind (`view` or `error`) and route pattern, and no column that
identifies a person. It carries `org_id` with the fail-closed default, the
restrictive isolation floor and one permissive arm, `SELECT` for church admins
(`is_admin()`); members read nothing. No client role can write it: the only
writer is the `SECURITY DEFINER` `usage_count_record()`, which takes the church
from `app_request_org_id()` and stores a pattern only from
`usage_page_patterns()`, the app's own route list. Its only foreign key is to
the tenant root, cascading, so the counts go with the church and
`delete_person()` has nothing to remove. The nightly `clean-up-expired-data`
job deletes counts older than 13 months through `usage_counts_prune()`.
`usage_counts_suite.sql` pins the columns, the grants, the refused inputs, the
read boundaries, the prune and the cascade.

### Group creation

Who may start a group is an org setting read by RLS and by a definer
function, so like directory visibility it is a typed column:
`organizations.group_creation_policy text not null default 'approval'
check (in ('open', 'approval', 'admins'))`
(`20261025000000_group_creation.sql`). `open`: any approved member creates a
group and it is live at once. `approval`: a member files a request an org
admin approves. `admins`: org admins only. `anon` has no grant on the
column; `authenticated` reads and (through the single org-settings UPDATE
policy above) the org's own admin writes it.
`org_group_creation_policy()` is the zero-argument `SECURITY DEFINER`
reader, shaped like `org_directory_visible()`: the caller's own org row,
NULL for anyone without one, so every comparison fails closed.

**Requests are rows of their own.** `group_requests` (`org_id` default
`app_current_org_id()`, the restrictive isolation floor, composite FKs
`(requested_by, org_id)` into `profiles` and `(group_id, org_id)` into
`groups` with `on delete set null (group_id)`) holds a pending request
rather than a `status` column on `groups`, so nothing that treats a
`groups` row as a live group — the one-group signup enrolment in
`handle_new_user()`, the directory helpers, the
one-calendar-per-group invariant — needs a new predicate. Its permissive
policies compose on the floor as `ORG AND (arms)`:

- read: the requester (`requested_by = auth.uid()`) or an org admin;
- insert: the requester themselves, `is_member()`, `status = 'pending'`
  with no reviewer, timestamp or group, **and**
  `org_group_creation_policy() = 'approval'` — the policy, not the UI, is
  what keeps a request out of an open or admins-only org;
- update: org admins, on `status = 'pending'` rows only, with a `WITH CHECK`
  of `status in ('pending', 'declined')` so `'approved'` is unreachable by a
  plain UPDATE and a decided request cannot be re-decided (a stale decline
  after an approval matches zero rows). Decline is that UPDATE; approval is
  the RPC below. No DELETE policy: a declined row is the record.

**Creation is a `SECURITY DEFINER` RPC, not widened RLS.** A group needs
three rows — `groups`, its leader's `group_members` row and its one
`event_calendars` row — and the browser cannot write them in one
transaction, so `group_create(_name, _description, _leader_id)` and
`group_request_approve(_request_id)` do, over an un-granted plpgsql core,
`group_create_for(_org, _name, _description, _leader, _created_by)`. The
org checks in their bodies replace the isolation policy on this surface:

- both entry points resolve the org **from the caller's own `profiles`
  row** (`auth.uid()`, not pending), never from a parameter;
- `group_create()` lets an org admin name any leader, refuses a non-admin
  who names anyone but themselves (`GC005`), and refuses a non-admin unless
  the org's policy is `'open'` (`GC001`);
- `group_request_approve()` requires the caller to be an org admin
  (`GC005`) and looks the request up by id **and** that org, so a foreign
  id is the same `GC004` as a missing one;
- the core asserts the leader is an approved member of that org (`GC003`)
  before writing, and every row it inserts carries that `org_id`.

`GC002` is no principal or a pending account; `GC006` a blank name; `GC007`
a name over 120 or a description over 1000 characters, the same limits
`group_text_length_check()` holds on `groups` and `group_requests`. Grants:
EXECUTE on the two entry points and the reader revoked from `public` and
`anon`, granted to `authenticated`; the core revoked from everyone
including `service_role`. `schema_tenancy_lint.sql` check 4 only sees that
the bodies mention `org_id`; `supabase/tests/group_creation_suite.sql` pins
the grants, every mode, the approve path and what it writes, the zero-row
decline and setting writes, and the cross-org floor.

**Consequences stated on purpose.** An org admin who names someone else as
leader is not a member of the new group (org admins are not implicit
members). The first member-created group is the org's second, after which
`handle_new_user()`'s one-group enrolment stops enrolling new signups
anywhere until a leader adds them; the rule is unchanged.

### Group discovery

Whether members can find and ask to join groups is three columns read by
definer functions and never by a policy
(`20261026000000_group_discovery.sql`): `organizations.group_discovery
boolean not null default true` (the ceiling: `anon` has no grant on it,
`authenticated` reads it and the org's own admin writes it through the
single org-settings UPDATE policy), `groups.is_private boolean not null
default false` (a leader hides their group from non-members whatever the
org switch says — private can only hide more, never less) and
`groups.join_policy text not null default 'approval' check (in ('open',
'approval'))`. **The `groups` SELECT policy is unchanged**: a non-member
still reads no `groups` row, so `/g/<id>` stays a 404 for them, and a
private group is not a new kind of row but a flag on one.

### Org time zone

`organizations.timezone text not null default 'America/New_York'`
(`20261029000000_org_timezone.sql`) is the one zone every event time is
entered and displayed in; it is a display setting, read by no policy and no
definer function. Same grant shape as the other org settings: `anon` has no
SELECT or UPDATE grant on the column (it holds only Supabase's pre-existing, inert table-level INSERT), `authenticated` reads it (every signed-in member's
event surfaces format in it, through the request-scoped
`getOrgTimeZone()` in `lib/time/orgZone.ts`), and the org's own admin writes
it through the single org-settings UPDATE policy. The database is the one
gate on what the column holds: a `before insert or update` trigger,
`organizations_timezone_check()`, refuses with a `check_violation` anything
but an exact, case-sensitive `pg_timezone_names` entry outside the `posix/`
tree — the set `Intl` formats in — so a POSIX rule string, an offset or a
case variant that `at time zone` would take never reaches a reader, and the
readers pass the stored name to `Intl` as is. On the web side
`isValidTimeZone()` in `lib/time/zone.ts` asks `Intl` directly and
`getOrgTimeZone()` falls back to `siteConfig.timeZone` with a logged error,
so a page render cannot fail over its zone; the reminder edge function
formats in the stored zone with no second check. The Settings picker lists
`Intl.supportedValuesOf()`, which can run ahead of the database's zone data;
a name the database does not yet know fails the save with an error toast
rather than being stored. `supabase/tests/org_timezone_suite.sql` pins the
default, the grants, the admin-only write (a member's and another org's
admin's UPDATE each touch zero rows), the rejections and the accepted
spellings. The edge functions read the same column on `listActiveOrgs()`'s
org-anchored select (see `service-role-inventory.md`, Edge Functions).

`discoverable_groups()` is the one read behind Find a group and
Directory › Groups. Tenant anchor: the caller's own `profiles` row
(`auth.uid()`, not pending); it returns the caller's own groups always,
every other non-private group while the org switch is on, and private
groups additionally for an org admin, with only the columns the row shows
(name, meeting time, member count, the two flags, the viewer's role, their
pending-request state, and the group's color from its oldest calendar). With the switch off an org admin sees no
more than a member: they manage groups on Admin › Groups.

**Join requests are rows of their own.** `group_join_requests` (`org_id`
default `app_current_org_id()`, the restrictive isolation floor, composite
FKs `(group_id, org_id)` into `groups` and `(profile_id, org_id)` into
`profiles`, one pending row per `(group_id, profile_id)` by partial unique
index) has one permissive policy, SELECT for the requester, holders of the
group's `members` permission (its leaders always) and org admins, and **no client write grant at all**: table-level
INSERT, UPDATE and DELETE are revoked from `anon` and `authenticated`, so a
direct write fails with `42501` rather than matching zero rows. Every write
goes through:

- `join_group(_group_id)` — org from the caller's own `profiles` row; the
  group is looked up by id **and** that org; the org switch must be on and
  the group not private. All four failures are the same `GJ001`, so the
  response never says whether a hidden group exists. Then the core.
- `join_group_apply(_group_id, _actor_id)` — the policy branch: `open`
  writes the `group_members` row (and resolves any stale pending request
  with no reviewer); `approval` files a pending request. Plain plpgsql with
  EXECUTE revoked from everyone including `service_role`: it carries no
  discovery or privacy gate, so only a wrapper that has applied its own
  gate (`join_group()` today; an invite-link wrapper later) may reach it.
  It still asserts the actor is an approved member of the group's org
  (`GJ002`) and not already in it (`GJ003`).
- `review_group_join_request(_request_id, _approve)` — org from the
  caller's own `profiles` row; the request is selected by id **and** that
  org with `for update`, and the caller must hold its group's `members`
  permission (every leader does) or be an org admin, else `GJ004` (the same as a missing id), as is a
  request filed through an invite link since revoked. Approve writes the
  membership and marks the row in one transaction.

`pending_group_join_requests(_group_id)` is the list for holders of the
group's `members` permission (its leaders always) — the one place they read the
name and email of a profile they may not share a group with. It is scoped to
pending requests for a group where the caller holds that permission (or any
group, for an org admin), returns name, preferred name and email
only, and honours `hide_email`. `supabase/tests/group_discovery_suite.sql`
pins the grants, what a non-member, a member and an org admin each see,
open vs approval joining, who may review, the org switch as a ceiling,
every direct write path and the cross-org floor;
`e2e/group-discovery.spec.ts` asserts the rendered consequence.

### Supper club

A group's Supper club (`20261205000000_supper_club.sql`) is a set of
`supper_*` tables, each with `org_id` and the restrictive floor. The tables a
`supper_club` policy reads by group (`supper_rotation_dates`, `supper_parties`,
`supper_party_members`, `supper_party_addresses`, `supper_party_notes`,
`supper_party_unavailable_dates`, `supper_drafts`, `supper_tables`,
`supper_seats`, `suppers` and `supper_contributions`) carry a
`(rotation_id, group_id, org_id)` key pointing at their rotation, so the group
such a policy reads is always the rotation's own. The rest reach the tenant
through other composite keys: `supper_replies` and `supper_reminder_passes`
through `(supper_id, org_id)` to their supper, `supper_feed_tokens` and
`supper_reminder_sends` through `(profile_id, org_id)` to a profile. A supper is its own dated
row in `suppers`, never an `events` row, so nothing reaches the group
calendar or the group's subscription.

Two things are private, and each lives in its own table because a row policy
cannot hide one column:

- **A host's address** (`supper_party_addresses`): read by the party, whoever
  holds the group's `supper_club` permission (its leaders always), and the parties seated at a table one of that party's
  suppers is at, while the host is still seated there and only for a supper
  the guest's own seat was in place for (`seated_at <= starts_at`,
  `supper_address_party_ids()` since
  `20261207000000_supper_address_attendance.sql`). A party seated partway
  through a rotation reads the address of a host with a supper still to come
  at its table, never of a host whose only supper there was held before it
  joined. The calendar link applies the same rule on the service client.
  Tables, seats and suppers are
  created only by `supper_tables_publish()`, so before publish no guest reads
  any address. Later writes only narrow or reschedule what publish made: a
  withdrawal sets `left_at` on the party's seats (`supper_party_withdrawn()`),
  and the host or a holder of the group's `supper_club` permission may change a supper's start, host or
  `host_unavailable` under its RLS policy and column grant, checked by
  `suppers_guard()`.
- **Allergies and food needs** (`supper_party_notes`): read by the party,
  holders of the group's `supper_club` permission (its leaders always), and the host of a supper the party was seated in time for
  (`supper_food_note_party_ids()`).

Neither has a church-admin arm: a church admin outside the group reads
neither. Parties, seats, tables and suppers are read by holders of the group's
`supper_club` permission (its leaders always) and the parties at the same table; rotations by the group's members once out of draft.
The policies reach each other only through the six zero-argument definer
helpers listed in `service-role-inventory.md`, so there is no policy cycle.
The per-person calendar link (`supper_feed_tokens`) follows
`calendar_subscription_tokens`. The reminder's sent record
(`supper_reminder_passes`, `supper_reminder_sends`) is service-key only, like
the event reminder's, and the nightly `clean-up-expired-data` job deletes a
church's passes older than 35 days through `supper_reminder_passes_prune()`.
A reply is written by the person or the other person in the same party, a
rule `supper_replies_guard()` checks on the party seated at that supper,
after `supper_reply_lock()` has locked the supper's rotation and the supper
in the caller's own org so the reply cannot race a move or a rotation end.
Home's next-supper card reads all of this on the cookie client, so it shows
only what the Supper club page would. Deleting a rotation date goes through a
route that reads who to email on the service client, scoped to the caller's
org, before the delete takes the suppers and seats, and sends only after the
cookie client's delete passes row security.
Proofs: `supabase/tests/supper_club_suite.sql`
for every viewer, and `e2e/supper-club.spec.ts` for what a guest, an unseated
member and someone outside the group see, on the Supper club page and on Home.

### Group invite links

Whoever holds a group's `members` permission (its leaders always) and the org's
admins mint links into that group
(`20261027000000_group_invites.sql`). `group_invites` (`org_id` default
`app_current_org_id()`, the restrictive isolation floor, a composite FK into
`groups`, a DB-minted plaintext `uuid` token, `expires_at`, `max_uses`,
`revoked_at`) is read, created and revoked by those holders and admins under
three permissive policies; the UPDATE is confined by column grant to
`revoked_at` and cannot clear it again, and there is no DELETE policy or
privilege. `group_invite_uses` holds one row per redemption, is readable by
the same people and writable by no client at all. `access_requests` gains
`group_id` and `group_invite_id` (composite FKs, column-list `set null`)
and `unique (id, org_id)` so the use row can reference it.

Redemption is two `SECURITY DEFINER` functions whose bodies are the tenant
boundary. `group_invite_redeem()` (service_role only) locks the invite row
the token selects, takes the org from it, and writes the request and the use
row in one transaction. Under the church's `organizations.invite_link_policy`
of `join` (the default) the request is approved, and the route mails the setup
link and clears the token if the mail never left; under `ask_admin` the
request is pending with no token, nothing is mailed, and a church admin's
approval admits the person. `group_invite_join()`
(authenticated) takes the org from the caller's own profile and refuses an
invite from any other org as `GI001`, the same as a dead link; a private
group admits at once (the link is the approval), otherwise
`join_group_apply()` applies the group's `join_policy`. One dead-link code
(`GI001`) covers unknown, revoked, expired, used-up and foreign alike, so
the page never says which. `supabase/tests/group_invites_suite.sql` pins the
grants, who may mint and revoke, both redemption paths, the cap and the
cross-org floor; `e2e/group-invite.spec.ts` asserts the rendered consequence.

Anonymous org resolution therefore ends with this feature: the slug join
page is gone, `app_request_org_id()` collapses to the principal's org, the
anonymous `access_requests` INSERT policy is dropped (a household invitee
files their request through `app/api/family-invites/request/route.ts`,
anchored on the `family_invites` row), and no client sends an org header.

### Content reports and blocking

`content_reports` (`20261231060000_content_reports_and_blocking.sql`) holds a
member's report on a prayer request, a prayer comment, an announcement
comment or a profile. It carries `org_id` with the fail-closed default, the
restrictive isolation floor, and composite foreign keys into every row it
names (the reported row, the reporter, the named writer, the group, the
church admin who closed it), each `on delete set null (<col>)` so the report
and its copy outlive what was reported. One permissive SELECT policy shows a
report to its reporter and to church admins; no client role may write it.
Every write goes through the `SECURITY DEFINER` functions under "Content
reports" in [`service-role-inventory.md`](service-role-inventory.md), which
take the org from the reported row or the report row, never a parameter.

Blocking reuses `blocked_people`. The read policies on `prayer_requests`,
`prayer_comments` and `announcement_comments` leave out a row whose named
writer the viewer blocked, unless the viewer looks after it (the prayer or
announcements permission, or a prayer team's lead; never `is_admin()`), through
the security-invoker `viewer_blocked()`. An anonymous request and a
hidden-name comment are never left out: their writer is a keyed hash the
database can't match. The one service-key comment read,
`readHashOnlyPrivateComments()`, is filtered the same way in
`lib/prayer/board.ts`.

### Group context (app layer)

The URL segment `/g/<groupId>` names the group a request is about, and
`requireActiveGroup()` in `lib/groups/server.ts` is what every page and the
layout under `app/g/[groupId]/` call first. It verifies membership on
**every request** through `group_members` (the own-rows SELECT arm above),
memoized only within the request by React `cache()`; nothing survives
across requests. A malformed id 404s before any query runs. A signed-in
viewer who is not a member of a real group gets the same 404, never a 403
or a redirect, so the response does not confirm the group exists. For
leader-only pages, `requireGroupLeader()` 404s a member who does not lead
the group; every Group settings page instead gates through
`requireGroupSettingsAccess()`, which reads who opens the section from
`GROUP_SETTINGS_SECTIONS` and redirects anyone else in the group to its
Home, because a member of the group is not enumerating anything there.

The `two42-group` cookie is a **preference, never an authority**. The
middleware writes it on every `/g/<uuid>/…` response (server components
cannot set cookies), and the only readers — `getActiveGroup()` for org-level
surfaces that need a target group, and the middleware's legacy-route
redirect — intersect its value with the verified membership list through
`resolveActiveGroup()`: a cookie naming a group the viewer is not in is
ignored and the first membership (by `joined_at`) applies. The client hook
`useActiveGroup()` never reads it at all; it derives the active group from
the URL and the membership list the root layout serialised.

`loadGroupMemberships()`, `loadHomeCards()`, `getGroupCalendar()`,
`ensureGroupCalendar()`, `getGroupSettings()` and `getServingLinkMode()`
are tier C helpers under `scripts/check-service-role-org-scope.mjs`: they take a `SupabaseClient`
parameter, so every chain carries the caller's already-validated `org_id`
(the viewer's own RLS-scoped `profiles.org_id`) and, where the row is
group-owned, the verified active group's id. The membership loader throws
on a failed read (of memberships or of the calendars that give them their
color); the root layout and the middleware's legacy redirect are the only
callers that catch it, and both fall back to no group, so an error never
resolves a group anywhere. `getGroupSettings()` and `getGroupCalendar()`
throw on a failed read for the same reason: the Group details form saves
the settings back, so a read failure must not render as blank defaults, and
`ensureGroupCalendar()` inserts only after a lookup that confirmed the
group has no calendar — a failed lookup returns null without inserting,
so an outage cannot give a group a second calendar. No service-role client
is involved in group context.

`getDiscoveryOn()` in `lib/groups/discovery.ts` reads the org switch
through the cookie-bound request client and **fails closed to `false`**: a
read error or a missing row renders discovery as off everywhere (no "Find
a group" link, `/find-a-group` a 404, the Groups tab showing own groups
only), exactly as the pre-discovery stub did. `discoverable_groups()` and
`join_group()` enforce the truth regardless of what the UI offers, and the
browser-side `.rpc()` calls run on the cookie-bound client, so no
service-role client is involved anywhere in discovery.

The bearer-token ICS routes are the one service-role surface that crosses
the group boundary: `app/api/calendar/feed.ics/route.ts` reads the token
owner's `group_members` rows (scoped to the token's org) and the feed is
`.in("group_id", …)` over exactly those groups — a `?group=` value the owner
is not in intersects to an empty calendar, never a distinguishing status —
and `app/api/events/[id]/ics/route.ts` 404s when the owner is not a member
of the event's group, the same status as a cross-org id. The two cron edge
functions iterate org → group (→ team) with an explicit `group_id` /
`team_id` on every query; the recipient resolver drops an RSVP from someone
who has since left the group.

## Messages

Conversations and everything hanging off them
(`20261231000000_encrypted_messages.sql`) are org-owned tables like any other:
each has `org_id` with the fail-closed default, the restrictive isolation
policy, and composite foreign keys. Three things are particular to them: the
within-org boundary, that two of the three surfaces enforcing it sit outside
`public`, and that the server stores what is sent as ciphertext it has no key
for. What the server can and cannot see is in
[`docs/design/MESSAGES-ENCRYPTION.md`](../design/MESSAGES-ENCRYPTION.md).

Encryption is not a tenant boundary. Which church a conversation belongs to
and who may read its rows are decided here, by `org_id` and row security,
whether or not anyone can open the bytes.

### Who can read a conversation

One function decides: `conversation_reader(_conversation_id, _profile_id)`.
Clients ask it through `can_read_conversation(_conversation_id)`, which passes
`auth.uid()`. It is true when the church's **Messages** setting is on, the
person is not pending, their profile is in the conversation's org, and:

| Kind | Who |
|---|---|
| `direct`, `chat` | a `conversation_members` row with no `left_at` |
| `group` | a current `group_members` row, and the group's chat switch on |
| `team` | a current `team_members` row, and the team's chat switch on |
| `event` | in the event's group with an account, and a host or Going or Maybe by their own answer with a spot; and the event's chat, RSVPs and Who's coming on, for an event that does not repeat |

Group and team access is **computed, not copied**. A group chat has no member
list of its own: the check reads `group_members` every time, so removing a
person from the group ends their reading and posting in the same transaction.
A `conversation_members` row in a group or team chat holds only that person's
read point and mute and grants nothing. The same holds in an event's chat.

`can_post_conversation()` adds two rules: in a direct message, neither person
has blocked the other, and an event's chat takes nothing once it has closed.

**An event's chat** (`20261231200000_event_chat.sql`) is computed the same way,
by `event_chat_entitled()`, from `group_members`, the event's hosts and
`rsvps`. `event_chat_host()` is `can_manage_event()` for a named person;
`supabase/tests/event_chat_suite.sql` holds the two to one answer. A church
admin who neither hosts nor answers is not in it. `event_chat_people` is only
the list of who the phones were last told about, so the next change can queue
an add or a remove, and where in the chat each person's stay began, which
`event_chats()` tells that person alone: no client role reads the table, and it
grants nothing.

The chat closes 168 hours after the event ends (two hours after its start when
it has no end). From that moment `can_post_conversation()` refuses, and a
trigger on `mls_messages` refuses an insert for every role; reads go on. The
server cannot tell a message from a reaction, an edit or a removal, so it
refuses them all. A photo's uploader cannot delete its file after the close.

The people in it see who else is in it, never why. The chat is hidden while
Who's coming is off, so it cannot show who answered when the event page does
not. `event_chat_hosts()`, which the phones ask before they apply a host's
removal of a message, answers only someone in the chat.

A direct message or chat is only ever created by `conversation_start_direct()`
and `conversation_start_chat()`, and people are only added by
`conversation_add_members()`. All three require the caller and every person
they bring in to be approved members with an account who share at least one
group, with no block either way. `conversation_add_members()` checks only the
people the call adds: someone named who is already in the chat is skipped,
neither checked nor refused, and the call succeeds without changing their row.
A refusal gives one error for every reason, so it does not say which. A chat
holds at most 100 people.

A church admin has no standing access to a conversation they are not in. They
see reports (`reported_messages`), each with the readable copy the reporter's
phone sent: the reported message, up to five earlier messages of the same
conversation (`reported_message_context`), and the message's photos. A leader
of a group sees reports on that group's chat only, never on an event's. A report
from an event's chat stays, with its copies and photos, when the event or its
group is deleted, and church admins still read and dismiss it. Earlier messages are read
by the report's reporter and its reviewers, through `report_readable()`, and
written only by `message_report()`.

**Removing a reported message.** A church admin can remove a message that was
reported. `report_remove_message()` is the only thing that writes
`message_removals`, and it writes a row only when `is_admin()` is true for the
caller: a group's leader sees a report on the group's chat but cannot remove.
The row is the server's word that a church admin made the removal. No client
role inserts, updates or deletes it, so a phone that hides a message because
the row exists is never acting on what another phone sent. Whoever can read
the conversation reads the row, and so does whoever can review its reports.
The `mls_messages` row stays, so the conversation's order is untouched.
`supabase/tests/messages_reports_suite.sql` pins each of these.

A person reads only their own `conversation_members` row. Nobody reads another
person's read point from the server: Seen is an encrypted row like any other.

With **Messages** off (`organizations.messages_enabled`, the default) every
conversation is hidden, and a trigger on `mls_messages` refuses inserts for
every role, the service key included.

### What the web reads

The web app has no Messages. It reads the church's switch
(`organizations.messages_enabled`, the caller's own row), a group's and a
team's `chat_enabled`, and from `conversation_list()` only `last_seq`,
`last_read_seq` and `muted`, to count the conversations with something new. An
event's page also reads the `id` of that event's `conversations` row, which row
security returns only to people in the chat, and shows its card only then.
All of it goes through the cookie-bound request client, so row security
decides what each person's count includes; no service-role client is
involved. The Messages entry points and the count never read `mls_messages`,
`devices`, `key_packages` or `reported_messages`. The one web reader of
`reported_messages` is report review (`lib/messages/reports.ts` and
`app/api/messages/reports/route.ts`), which shows church admins and leaders
the readable copy a reporter sent, under the rules in "Who can read a
conversation" above. `lib/messages/noContentOnWeb.test.ts` fails if any other
page, component or helper reads one of those tables, and allows only those two
files to read `reported_messages`. A link to a conversation
(`/messages?with=`, `?group=`, `?team=`, `?event=`) carries an id for the phone app to
open; the page it lands on reads none of it. The group switch is written
through `group_settings` under its leader-only policies, the team switch only
through `team_chat_set()`.

### Messages backup

`messages_backups` holds one sealed backup per person, and only its owner
reads, writes or deletes it: every policy is `profile_id = (select auth.uid())`
under the isolation policy. No client role can select its `ciphertext` column;
the owner reads it only through `messages_backup_fetch()`, a `SECURITY DEFINER`
function that resolves the org from the caller's own profile and counts each
read in `messages_backup_tries`, which no client role can read or write. The
owner reads and writes `passkey_id` and `passkey_sealed_key` directly, under the
same policies: a sealed copy of their Messages key that only their passkey opens.
Those two hold one passkey, for app versions that know of only one;
`messages_backup_passkeys` holds one row for each passkey that opens the backup,
owner-only under the same isolation policy, with composite foreign keys, and its
rows go with the backup.
`supabase/tests/messages_backup_suite.sql` pins each of these.

### Devices and key packages

A person's phone is a `devices` row: an id the phone chose and the public key
of its MLS credential. Each device is a member of the MLS group in its own
right. `device_register()` resolves the org from the caller's profile, refuses
a pending person and a church with Messages off, and holds a person to five
devices. A device id that exists is never re-pointed: registering it again
succeeds only for its owner with the same key. A person reads only their own
rows.

A phone someone signed out of by hand keeps its row, with the time in
`signed_out_at`, set only by its owner through `device_set_signed_out()`.
`private.remove_signed_out_devices()` deletes it after 90 days, by the row's own
id and `org_id`. A push to a phone whose sign-in has ended goes without the
encrypted message: `push_devices_signed_in()` answers for one church's rows only,
by `_org_id`.

To add a device to a conversation, another device needs one of its **key
packages**: one-time public material the device uploads in batches
(`key_packages_upload()`, at most 100 unclaimed per device; a package the
device uploaded before, claimed or not, is not stored again). The rules:

- **No client reads `key_packages`.** It has the restrictive isolation policy
  and no permissive one, and no table grant. An owner counts their own supply
  with `key_packages_remaining()`.
- **Claimable once.** `key_packages_claim(_conversation_id, _profile_id)`
  returns one unclaimed package for each of the person's devices and stamps it
  claimed in the same statement, under `for update skip locked`, so two claims
  never get the same package. There is no last-resort package: a device with
  none left is left out until it uploads more.
- **Only by someone allowed to add that person.** The caller must be able to
  post in the named conversation, and the person must be able to read it, both
  by `conversation_reader()`. Server membership is therefore written first:
  a chat's members through `conversation_start_chat()` or
  `conversation_add_members()`, a group's or team's through their own tables.
  Every refusal is the same `MS003`, so it says nothing about the
  conversation, the person or their devices.
- **Not drainable by one member.** One claimer gets at most two packages a
  day for the same device and conversation (one to use, one to retry with),
  at most 20 a day for the same device across every conversation they share
  with its owner, and at most 1,000 an hour in all. So one member takes at
  most a fifth of a device's 100; several members together can take the rest,
  which the owner's phone restores by uploading more.

MLS does not check that a credential's identity is true. What makes a claimed
package belong to the person is that the server handed it out for a device it
authenticated; the phones show who is in a conversation from the group itself.

### The ordered log

`mls_messages` is one log per conversation. No client role has INSERT, UPDATE
or DELETE on it; rows are written only by two definer functions, each of which
resolves the org from the caller's profile, checks the device is the caller's
and that they can post, and then locks the `conversations` row. The locks
come in the order a device's removal takes them, the device rows first (the
sender's, and each welcome's recipient), then the person's sender lock, then
the conversation, so a send and a removal never wait on each other:

- `mls_message_send()` stores an application message or a proposal.
- `conversation_commit()` stores a commit, the welcome for each device it adds,
  and deletes the pending changes it carries, in one transaction, then moves
  the conversation to the next epoch.

Under that lock the function takes `seq = conversations.last_seq + 1`, so
sequence numbers only increase and never tie, and compares the epoch the row was
made in with `conversations.epoch`. **A row for any other epoch is refused**
(`MS008`) and stores nothing. Two devices that commit at once both made their
commit in the same epoch; the first to take the lock wins and the second is
told to apply the winner's and try again. Application rows are held to the
same rule, so a phone catches up before it sends.

Sequence numbers give the order, not a count. A device never sees the
welcomes addressed to other devices, and removing a device deletes the
welcomes addressed to it without renumbering anything, so both the rows a
device can fetch and the rows kept have gaps. A phone pages with `_after_seq`
and never waits for a particular number to arrive.

A welcome is addressed to one device (`recipient_device_id`), and that device
must belong to someone who can read the conversation. The SELECT policy shows
a welcome row only to the recipient device's owner; `mls_messages_fetch()`
narrows it further to the asking device.

A per-device and a per-person rate limit run in both functions (`MS002`).
Removing a device clears the sender of its rows, so a trigger first records in
`removed_device_sends` how many rows it stored in the last minute, and the
per-person limit counts that number for the next minute. Without it, removing
a device and registering another would start the limit again. The table holds
a person, a number and a time, and no client role reads or writes it.

`mls_message_send()` also records the sending person in
`mls_message_senders`, which keeps them after the device is removed, so
`message_report()` still refuses a person's report of their own message. The
row goes with the person's account, so a message from a deleted account can
still be reported. It is org-owned, with the restrictive isolation policy and
no permissive one: no client role reads or writes it.

The server cannot read a commit, so it cannot check that a commit does what
the membership says. It decides who may post and who receives; the phones
decide who holds keys.

### Membership the server changes

When someone joins or leaves a group or team, is added to or leaves a chat, or
registers or removes a device, a trigger writes a row to
`conversation_pending_changes` for each conversation that has had its first
commit. The next member device to come online commits the change and names the
rows in `conversation_commit()`, which deletes them. A membership row moved in
place to another group, team or person queues a remove for the old one and an
add for the new.

Before the first commit nothing is queued: whoever makes it adds everyone who
is in the conversation then. Someone can join, or register a phone, while that
commit is being prepared, so `conversation_commit()` queues an add for every
device of a current reader that a first commit carries no welcome for, apart
from the committing device. The triggers take a share lock on a conversation
still at epoch 0, so a change waits for a first commit that is being stored
and lands either in that commit's check or in the queue.

**Access never waits for that commit.** `conversation_reader()` reads current
membership, so a removed person's table reads, posts, key-package claims and
photo reads are refused in the transaction that removed them, and the next row
stored is not broadcast to them. A key-package claim asks again after it takes
the claimer's lock, so one that queued behind the same person's earlier claim
doesn't act on a check made before the removal. Two things already handed out
outlive it: a signed photo URL works until it expires, and a broadcast already
sent stays sent (see "Realtime" and "Photos" below). Until a device commits
the removal, their phone still holds keys for the epoch, but the server gives
it no new rows to open.

`profile_id` and `device_id` on that table carry no foreign key, on purpose: a
removal has to outlive the person and the device it names.

### Realtime: a policy no lint reads

New rows reach open screens over Supabase Realtime. Each person has one
private topic, `messages:<profile_id>`, and every conversation they can read
is announced there. The Realtime service decides who may join a private topic
by asking row security on `realtime.messages`: it sets `realtime.topic` to the
topic and tries a read and a write as the client.

The service asks only when a channel is joined, and caches the answer for as
long as the channel stays open. That is why the topic names a person and not
a conversation: a person never stops being themself, and losing access to a
conversation is handled where the broadcast is sent, on every insert, not
where the channel was joined.

`realtime.messages` is in the `realtime` schema. `schema_tenancy_lint.sql` is
scoped to `public` and the service-role guard reads TypeScript, so **neither
sees this policy**. `supabase/tests/messages_realtime_suite.sql` is its only
proof; a change to it needs a matching change there.

```sql
create policy "People can receive on their own topic" on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and topic = (select realtime.topic())
    and topic = 'messages:' || (select auth.uid())::text
  );
```

- It is the only policy. There is **no insert policy**, so no client can send
  a broadcast or a presence row on any topic, and no presence at all: Typing…
  and Seen are encrypted rows in the log.
- There is no policy for `anon`.
- Only the exact lower-case form of the caller's own id matches, so any other
  topic, a conversation's id included, joins nothing and raises nothing.
- Phones must subscribe with `config: { private: true }`. A public channel of
  the same name is not checked against this policy, and nothing from the
  database is sent to it: the trigger sends private broadcasts only.

**Who is told.** A statement trigger on `mls_messages` asks
`conversation_readers()` for everyone who can read the conversation at that
moment, by the same `conversation_reader()` every other check uses, and sends
one broadcast, event `rows`, to each of their topics. Someone who left a
group, a team or a chat, was made pending, or whose church or group turned
chat off, is not a reader, so the next row is not announced to them even if
their channel has stayed open since before. `conversation_readers()` is
executable by no client role, since it lists who reads a conversation.

**What is broadcast.** The payload is the conversation id and the highest
sequence number just stored, and nothing else (Realtime adds an id of its own
for the broadcast). The rows are read from the table, where row security
decides on every read. Never add anything to this payload.

A removal is announced the same way. A statement trigger on `message_removals`
sends the same `rows` event, with the conversation id and the removed row's
sequence number, to each current reader's own topic, and a phone that hears it
reads the conversation again, removals included. There is no new topic and no
new policy on `realtime.messages`.

### Photos: storage policies no lint reads

A photo is encrypted on the phone with a key of its own, and the ciphertext is
uploaded to a private bucket, `message-photos`, at
`<org_id>/messages/<conversation_id>/<file>`. The key travels inside the
encrypted message, so the server holds a file it cannot open and no row that
names it. The bucket takes `application/octet-stream` only. It cannot share
the `avatars` bucket: that bucket's read policy lets every member of a church
read any key under the church's prefix, and permissive policies add up.

The restrictive "org isolation" policy on `storage.objects` already pins the
first segment for every bucket. Three policies scoped to
`bucket_id = 'message-photos'` add the rest, each requiring the second segment
to be `messages` and exactly three folder segments:

| Command | Who |
|---|---|
| SELECT | someone who can read the conversation named by the third segment |
| INSERT | someone who can post in that conversation |
| DELETE | the file's uploader |

Storage's `remove()` needs both SELECT and DELETE on the object, so an
uploader who can no longer read the conversation cannot remove a file through
the request client. There is no UPDATE policy, so a file is never replaced in
place.

As with realtime, **nothing lints these**: `storage.objects` is outside
`public`. `supabase/tests/messages_storage_suite.sql` proves that no key lands
outside `<org_id>/messages/<conversation_id>/` and that nobody outside a
conversation reads its files. A signed URL minted while a person could read a
file stays valid until it expires (`SIGNED_URL_TTL_SECONDS`, one hour); what it
returns is still ciphertext.

### Report photos: storage policies no lint reads

A reported photo is the one message photo the server can open: the reporter's
phone decrypts it and uploads the copy to a second private bucket,
`report-photos`, at `<org_id>/reports/<report_id>/<n>.jpg`, `n` counting from 0
up to the report's `photo_count`. The bucket takes `image/jpeg` only. It
cannot share `message-photos`, which holds ciphertext only and is read by a
whole conversation.

Two policies scoped to `bucket_id = 'report-photos'` add to the org isolation
floor, each requiring the second segment to be `reports` and exactly three
folder segments:

| Command | Who |
|---|---|
| SELECT | whoever can review the report named by the third segment, by `report_photo_reviewable()`: a church admin, or the group's leader for a group chat. Not the reporter, whose phone already holds the photo |
| INSERT | the report's reporter, while it is open, for a file `<n>.jpg` below its `photo_count`, by `report_photo_uploadable()` |

There is no UPDATE or DELETE policy: a stored copy is never replaced, and no
client removes one. A file goes through `storage_cleanup_pending`, when its
report is deleted with the conversation or its reporter's account is deleted.
**Nothing lints these** either; `supabase/tests/messages_reports_suite.sql`
proves that no key lands outside `<org_id>/reports/<report_id>/`, that only
the reporter uploads, and that nobody but a reviewer reads a file. A signed
URL minted for a reviewer stays valid until it expires
(`SIGNED_URL_TTL_SECONDS`, one hour).

### Deleting a person

`delete_person()` deletes the person's devices, and with them their key
packages and any welcome waiting for them. The rows their devices sent stay:
the foreign key clears `sender_device_id`, the profile's cascade deletes their
`mls_message_senders` rows, and a phone shows a row with no sender as from a
deleted member. Their removal is queued in each conversation
they were in. It finds the files they uploaded by Storage's own `owner_id`,
returns the keys as `message_photo_keys`, which `deletePerson()` removes from
`message-photos` through `removeMessagePhotoObjects()`, and their conversation
rows and blocks go. A report they filed stays with no reporter, and a report
on something they sent stays with no sender. What they sent with their
reports goes: the earlier-message copies are deleted, and the report photos
are returned as `report_photo_keys`, which `deletePerson()` removes from
`report-photos` through `removeReportPhotoObjects()`.
`supabase/tests/messages_deletion_suite.sql` and
`supabase/tests/messages_reports_suite.sql` pin each of these.

### Pending file removals

Once a person, a conversation or a report is gone, nothing else names their
files, so the key is kept where a retry can find it. `delete_person()` writes
each of the person's message photos and report photos to
`storage_cleanup_pending` in the same transaction, with the org resolved from
the target's own profile, a before-delete trigger on `conversations` does the
same for every file under a conversation that is deleted with its group or
team, and one on `reported_messages` for every photo of a report that is
deleted. `event_photo_queue_cleanup()` writes an event's cover photo when the
event stops using it: the old one when it is changed or removed, and every file
in the event's folder when the event itself, not one of its dates, is deleted.
`team_file_queue_cleanup()` writes a team's PDF when its item is deleted, also
with its team or group.
The table is org-owned with the restrictive
isolation policy and no permissive policy: no client role reads or writes it,
and a check constraint keeps each key under its row's `org_id` prefix.

A row goes only once Storage confirms its file removed:
`removeMessagePhotoObjects()`, `removeReportPhotoObjects()` and, right after a
host saves or deletes or an editor deletes a PDF, `removePendingEventPhotos()`
and `removePendingTeamFiles()` delete the rows of the files they removed, and the nightly `clean-up-expired-data` job removes
the rest per church and per bucket, a suspended church included, at most 1,000
keys per call and never a key outside `<org_id>/messages/` in `message-photos`
`<org_id>/reports/` in `report-photos`, `<org_id>/events/` in `event-images` or
`<org_id>/teams/` in `team-files`,
and deletes the rows Storage
confirmed. Because `remove()` reports only the files it removed,
the job first calls `storage_cleanup_pending_settle(_org_id)`, which deletes
the church's rows whose file is already gone, for example one its uploader
removed. It also deletes a row whose key holds a file stored after the row was
written: that is someone's new upload under the same key, and the job removes
by key, so the row must not outlive the file it was for. Before that it
queues every stored report photo of the church whose report is gone or has no
reporter: Storage's uploader checks the upload policy in a savepoint it rolls
back, so the lock `report_photo_uploadable()` takes is released before the
file's row is written, and a photo can land after the deletion that listed the
report's files. It also queues every event photo over a day old that no event
names, and every team PDF over a day old that no item lists, which are uploads
whose save never finished. When that call fails
the job removes nothing for that church in that run. Every one of those service-role chains filters on `org_id`; see
[`service-role-inventory.md`](service-role-inventory.md), "Pending file
removals".

## Storage tenancy

`storage.objects` has no `org_id` column, so the first path segment of the
object key is its analogue (CWA-57 /
[#328](https://github.com/cwaits6/two42/issues/328)). Every object key is
org-partitioned:

```
avatars/       <org_id>/profiles/<profile_id>/avatar.jpg
               <org_id>/family-members/<family_member_id>/avatar.jpg
               <org_id>/families/<family_id>/photo.jpg
event-images/  <org_id>/events/<event_id>/<name>.jpg
message-photos/ <org_id>/messages/<conversation_id>/<file>
report-photos/ <org_id>/reports/<report_id>/<n>.jpg
team-files/    <org_id>/teams/<team_id>/<item_id>.pdf
```

`storage.foldername(name)` returns the folder segments excluding the
filename, so `(storage.foldername(name))[1]` is the org, `[2]` the kind,
`[3]` the entity id — and the restrictive floor is the direct translation of
the table-level one
(`20260803000000_storage_org_partitioned_policies.sql`):

```sql
create policy "org isolation" on storage.objects
  as restrictive for all to anon, authenticated
  using      ((storage.foldername(name))[1] = (select public.app_request_org_id())::text)
  with check ((storage.foldername(name))[1] = (select public.app_request_org_id())::text);
```

The 17 permissive policies are factored `ORG AND (arms)` like every
org-owned table, and the per-entity arms compare as text
(`entity.id::text = segment`, never `segment::uuid` — a non-UUID segment
must deny the row, not raise `22P02`). On the app side, every key is built
by `lib/storage/paths.ts` and every upload/delete goes through
`lib/storage/upload.ts`, which resolves the org once per call via
`resolveRequestOrgId()` and prefixes it — call sites pass relative paths and
structurally cannot omit the org. The server-side delete with no session to
resolve an org from is `removeAvatarObjects()` in `lib/storage/delete.ts`, which
takes the org from a validated anchor and refuses a key under another org.
The phone app uploads event photos directly, with the key built by
`orgObjectPath()`, and the bucket's host-only write policies check its org, kind
and event.

Both apps upload a team's PDF directly to `team-files`, because a server
route's request body is limited to less than the 10 MB a PDF may be. The bucket
takes only `application/pdf` up to that size, but that is the sender's word: the
server reads the stored bytes before it lists the item, and no SELECT policy
opens a file no item lists. There is no UPDATE or DELETE policy, so a checked
file can't be swapped. `delete_person()` leaves the `teams` kind alone on
purpose: the PDFs belong to the team.

`supabase/tests/storage_tenancy_suite.sql`
proves the isolation (cross-org read/insert/update/delete all denied, with
own-org positive controls) and pins the policy shape structurally.

The columns that store a photo's address are held to the row's own folder,
not only its org: `profiles.avatar_url` must sit under
`<org_id>/profiles/<id>/`, `family_units.photo_url` under
`<org_id>/families/<id>/` and `family_members.avatar_url` under
`<org_id>/family-members/<id>/`, as a public `avatars` URL with one plain file
segment. `events.cover_photo_url` is held the same way, by a check constraint, to
`<org_id>/events/<id>/` in `event-images`, and only the event's own row can hold
one, never one of its dates (`20270101130000_event_cover_photo.sql`,
`supabase/tests/event_cover_photo_suite.sql`). Without this a member could point their profile at another member's
photo in the same church. `BEFORE` triggers check every new value, from every
writer (request client, service role, `records_apply_copy()`), and refuse with
`23514`; an unchanged value is not checked, so a row still holding an older
key shape stays readable as it is
(`20261231080000_profile_photo_own_folder.sql`,
`supabase/tests/profile_photo_own_folder_suite.sql`).

**Decision (ADR-3, revised by CWA-59 /
[#333](https://github.com/cwaits6/two42/issues/333)): both buckets are
`public => false`; reads go through signed URLs.** The original ADR-3
accepted public buckets as a deliberate trade-off — read secrecy resting on
unguessable UUID paths, with any ever-leaked URL (browser history, a
forwarded link, a proxy log) permanently readable across tenants. This is
the tracked revisit of that trade-off. The `/object/public/*` path no longer
serves either bucket; every render site exchanges the stored URL for a
signed URL via `createSignedUrl()`/`createSignedUrls()`, whose minting is
gated by the SELECT policies on `storage.objects` — dormant for reads while
the buckets were public, load-bearing now. Avatars keep the org-scoped
`"Public can view avatars"`; event images read through the event's group
(`"Group members can view event images"`: the key's `<event_id>` segment
joined to `events` under `is_group_member(e.group_id)`), so an org member
outside the group finds no visible row, the same as an org-B principal
minting for an org-A key; a leaked signed URL dies at its TTL. The pgTAP assertion that previously pinned "both public" now pins
"both private", so flipping a bucket back fails CI until this paragraph is
revisited again.

One deliberate deviation from the original ADR-3 prose: **no column-format
change and no data migration.** The old text assumed going private meant
"each column would need to become a path". Instead, `profiles.avatar_url`,
`family_units.photo_url`, and `family_members.avatar_url` keep storing
exactly the `getPublicUrl()`-shaped string they always have (and that
`scripts/rekey-storage-objects.mjs` writes back), and a pure parser
(`parseStoragePublicUrl()` in `lib/storage/paths.ts`) recovers
`{bucket, path}` at read time. That keeps the write path and the rekey
script untouched and avoids a backfill over member-PII rows for the same end
state. The signing helpers come in exactly two flavors, each owning its own
client construction: `mintSignedUrl(s)` in `lib/storage/upload.ts` (browser
context) and `lib/storage/read.ts` (server context, cookie-bound
`createClient()`). Neither accepts a `SupabaseClient` parameter, by design —
storage signing has no `org_id` predicate a callee could re-validate, so a
passed-in service client would mint cross-tenant URLs unchecked (the Tier C
shape).

The TTL is `SIGNED_URL_TTL_SECONDS = 3600` (`lib/storage/paths.ts`): it
matches the upload path's `cacheControl: "3600"` so signed-URL validity and
intended cache lifetime agree, keeps re-mint cost tolerable for avatars that
render on nearly every page (one mint per page load cycle), and turns a
leaked URL from a permanent capability into a same-day-dead one. Failure is
soft per item: a malformed stored value, a transient Storage error, or an
un-rekeyed legacy object (see ADR-4 below — such a key fails the org floor's
`[1] = org_id` check for *every* anon/authenticated RLS-constrained
principal, so post-CWA-59 no application read can reach it until the rekey
script — which runs with the service role and bypasses RLS — moves it)
renders as a missing image, never a crashed page.

The physical re-key of pre-existing (un-prefixed) objects is deferred to
`scripts/rekey-storage-objects.mjs` (ADR-4, see
[`scripts/README.md`](../../scripts/README.md)): a SQL
`UPDATE storage.objects SET name = …` would orphan blobs, because Storage
keys the physical file by `bucket/name`. A legacy key's first path segment
is not an org id, so the restrictive floor matches no row for it under *any*
RLS-constrained (anon/authenticated) principal: it is invisible to every
application client write path — deleting one is a
silent no-op: the `storage.objects` row and its blob both survive and the
caller still sees success — and, since CWA-59 made reads RLS-gated as well,
it is **unreadable to anon/authenticated application callers** too (while
the buckets were public it kept rendering via `/object/public/*`; that path
is closed — only service-role access, e.g. the rekey script itself, still
reaches such a key). This is why the
script is a hard precondition for the CWA-59 private-bucket deploy, not
merely cleanup. Nothing is orphaned by the delete path — the residue is the
opposite shape. A delete-then-reupload leaves the legacy object sitting at
its old key, still tracked by its own row, while the
entity's URL column now points at the new org-partitioned key. The script
moves legacy objects onto the partitioned layout, which is what makes them
deletable again; it deletes nothing, so anything already stranded at an old
key by a delete-then-reupload before it runs must be removed by hand.

## Signup and provisioning contracts

`handle_new_user()` resolves a signup's org **only** from server-owned
rows: approved `access_requests` and unclaimed `family_invites` matching
the email. Zero matches → the signup raises (`TN001`); matches in more than
one org → raises (`TN002`). Server-set `raw_app_meta_data ->> 'org_id'` may
disambiguate within the matched set, never widen it; client-supplied
`raw_user_meta_data` is never consulted for org selection.

The one other server-owned row it admits is a `member_without_account_adds`
row whose `id` is the new auth user's `id`: a leader adding a member who does
not use two42. The org, group and name come from that row, which the leader
wrote under an INSERT policy that checks the org and Manage members; only the
service-role admin API can choose a new user's id, so no sign-up request can
match one. Such a user's address must be a `no-login-<uuid>@no-login.invalid`
placeholder, and the profile is created with `has_login = false`. Details:
[`service-role-inventory.md`](service-role-inventory.md) ("Members without an
account").

A child without an account never has a `family_invites` row, so their email can't
sign up through that match: `family_invites_refuse_child()` raises `HP002` on any
write naming one, including the service role's, and
`family_members_retire_child_invites()` removes the invite and its unused access
request from a person who becomes one. An adult a church admin invited isn't one, even
listed as Child: `family_members.listed_as_adult` says so, and
`family_members_keep_listed_as_adult()` keeps client roles from setting it. The refusal locks the member row `FOR SHARE`,
so an invite racing a relabel can't commit alongside it. The same trigger raises `HP003`
on an invite naming someone outside its `family_id`: the composite FK ties org, not
household, and a claim links its accepter to the person named.

`provision_organization(name, owner_email)` builds a complete org in one
transaction: the org row — its `branding` jsonb seeded with the full
tenant-overridable contract (`display_name`, `accent`, `reply_to`; see
[`DESIGN.md`](../design/DESIGN.md)) — the org-level `giving_manage_mode`
setting, and an **approved access request for the owner** — so self-serve
onboarding is org-first: provision, then create the auth user, and the
fail-closed trigger needs no special case. Phase 4 must NOT solve
onboarding by adding a fallback branch to `handle_new_user()`. Nothing
routes by slug any more, so provisioning takes none, and
`organizations.slug` is dropped (`20261028000000_drop_org_slug.sql`).

An email founds at most one church: the partial unique index
`access_requests_one_founding_admin` on `lower(email)`, over requests with
`approved_role = 'admin'` and `status = 'approved'`, makes a concurrent second
call for the same owner wait for the first to commit, then fail, and
`provision_organization()` answers that violation with `TN005`. A denied
founding request doesn't count. Send invite and its retry update the one
founding row, so the index never refuses them.

An approved access request may name a `group_id` (and `group_invite_id`):
the group an invite link admits the person into. `handle_new_user()` enrols
that group — its composite FK pins it to the signup's org — and stamps the
new profile on the `group_invite_uses` row, ahead of the one-group fallback
that enrols a signup with no invite into an org's only group.

**`access_requests.approved_role`** (Phase 4a, `20260802000002`) names the
role `handle_new_user()` grants when an approved request resolves a signup:
NULL preserves the pre-Phase-4 behavior (`'member'`), and
`provision_organization()` stamps `'admin'` on the owner's seeded request —
that column is the entire founding-admin handoff; no new auth flow exists.
The anon-reachable INSERT policy pins `approved_role` to NULL, so no
visitor can self-request admin; only server-side (service-role) writes and
org admins — who already manage `profiles.role` within their org — can set
it.

Provisioning seeds **no teams, no group, and nothing group-owned**: a
calendar and an about page both belong to a group, and there is none at
provisioning time; the group's calendar is created when its first event or
color is saved. Teams are defined per group:
holders of the group's `teams` permission (its leaders always) create them in
Group settings › Teams
(`/g/<groupId>/settings/teams`) and designate capabilities per team
(`is_serving_role`) and leadership per membership
(`team_members.is_leader`). Nothing in the schema or app requires a team to
exist, so there is no platform-defined team name for a policy or surface to
depend on (`member_groups.functional_role` was dropped in `20260801000000`).
A newly provisioned org has no group either — the founding admin has no
profile at provisioning time, so nothing could be enrolled — and because
`teams.group_id` is required, no team can exist until group creation ships.
The one live org was backfilled by the group-model migration.

Provisioning **never moves an existing profile between orgs**. If a profile
with the owner's email already belongs to a different org, the call raises
`TN004` and the whole transaction rolls back. An unscoped
`update profiles set org_id = … where email = …` would be a cross-tenant
write: once Phase 4 exposes a caller, passing a competing org's admin email
would re-pin that admin into the caller's org, taking over the account. A
"who may provision" authorization guard does not address that, so the
primitive itself is closed here.

EXECUTE is revoked from `public`/`anon`/`authenticated`; `SECURITY DEFINER`
+ `search_path = ''` + that REVOKE is the entire authorization story — do
not add a GRANT to any client-reachable role without a caller check. The one
explicit GRANT is to `service_role` (`20260801000002`), which restates a
Supabase default so the Phase 4 server-side caller does not depend on it;
`service_role` is never reachable from a client, so it does not re-open
PostgREST RPC.

## Directory: what's stored is what's shown

Only two directory settings remain: `is_unlisted` and `hide_email` (email stays
stored because it is how people sign in). The other hide settings are gone:
their columns on `profiles` and `family_units` were dropped, after
`directory_retire_hidden_values()` had deleted the values they hid, and that
function went with them. The directory views read every other stored value as
it is, with no gate, so a value that is stored is shown to everyone who can see
the person or household.

The app applies `hide_email` by where it reads the address. No request-client
code reads `profiles.email`; the address has three read paths:

- the person reads their own through `get_own_email()`;
- a church admin reads every address in their own church through
  `admin_member_emails()`;
- everyone else reads `profiles_directory`, whose `email` comes from
  `profile_directory_email()` and is NULL when its owner hides it, for every
  caller. A household primary or spouse can still change the setting for
  someone in their household; they are not shown the address.

`npm run guard:tenancy` fails on a request-client read of all columns of
`profiles`, of `profiles.email`, or of either through an embed
(`scripts/check-profile-email-reads.mjs`). The three definer functions are
described in [`service-role-inventory.md`](service-role-inventory.md) ("Hidden
email helpers").

The database enforces the setting on the table itself: `anon` and
`authenticated` hold `SELECT` on every column of `profiles` except `email`, so
a request that selects, filters, orders or returns the column, directly or
through an embed, fails with `42501`. Insert and update grants are table-level
and unchanged, and the policies may still reference `email`. A column added to
`profiles` is unreadable to clients until a migration adds it to that grant.

No client role reads a hidden address through a write either. A household
primary or spouse edits someone in their household, including their hide
setting, but an update that names `email` on another person's row is refused by
the `profiles_email_by_owner_or_admin` trigger unless the caller is a church
admin. It fires on the column being named, not on its value, so a right guess
and a wrong guess get the same `42501`; the policy itself never compares the
address. A person naming their own `email` is held to its stored value by the
policy, and the sign-in trigger `handle_auth_user_email_change` and the service
role are not client roles, so the trigger lets them through.

One piece of this crosses a boundary worth naming.
**`family_units.phone_profile_id`** points the household phone at a spouse's
mobile, by composite FK with `on delete set null (phone_profile_id)`. The views
read the number from the owner's profile under the caller's RLS, with the same
listed and member filters as `members`, so an unlisted or moved-out owner gives a
blank number and a number that shows always has its owner's name beside it. Only
that spouse can choose their own number: `family_units_phone_owner_guard` raises
`HP001` otherwise, because a `WITH CHECK` cannot compare old and new values.
Clearing it is open to anyone the update policy allows.

A pending spouse has no household write path: `is_member()` is false for them, so
the update policy matches no row and `/api/household` refuses them. The other
spouse or a church admin clears a household detail on their behalf.

## Enforcement in CI

`supabase/tests/schema_tenancy_lint.sql` asserts, each with a negative
probe:

- **check 1** — every org-owned table has exactly one restrictive isolation
  policy referencing `org_id`;
- **check 2** — no policy on an org-owned table has a bare `true` predicate;
- **check 3** — every FK into an org-owned parent is composite on `org_id`;
- **check 3b** — every `ON DELETE SET NULL` on an `org_id`-carrying FK names
  a column list that excludes `org_id`;
- **check 4** — every `SECURITY DEFINER` function reading an org-owned table
  references `org_id`;

These are the suite's own labels (`-- Phase 2 check N` in
`schema_tenancy_lint.sql`), not list positions: the `SET NULL` assertion is
`3b`, so numbering the list 1..5 would cite every rule after it one off —
which is exactly how the `SECURITY DEFINER` rule came to be cited as
"check 5" here while the migration and the inventory called it check 4.

plus the Phase 0/1 checks (RLS enabled, `org_id` present, NOT NULL, the
exact `app_current_org_id()` default). The only remaining allowlist is for
local-stack stray tables that exist in no migration; the two by-design
table exemptions (`organizations`, `platform_admins`) are structural, not
data, and the composite-FK check names no exemption beyond that stray
table's own FK.

The lint reads the `public` schema only. Policies on `realtime.messages` and
`storage.objects` are outside it, and no other check reads them: see
"Messages" and "Storage tenancy" above for the pgTAP suites that stand in.

## Known limits (accepted, tracked)

- The server cannot read a commit, so it cannot check that the devices a
  commit adds or removes are the ones server membership names. A removed
  person's phone keeps the keys of the epoch it was removed in until a member
  device commits the removal; the server gives it no rows from then on.
- A reported message's text is the reporter's phone's copy, and so are the
  earlier messages and photos sent with a report. The server cannot check any
  of them against the ciphertext.
- A removed message's `mls_messages` row stays as ciphertext, and a phone
  running an app version from before removals does not hide it.
- A file in `message-photos` that no message points to any more, such as one
  whose message its sender deleted without the phone removing the file, stays
  stored until its uploader's account or its conversation is deleted. It is
  ciphertext, and its key was only ever inside the conversation.

- `feedback` and the giving key in `site_settings` stay org-level by
  decision: product feedback is about the app and read by org admins, and
  the giving setting is org policy. Storage event-image keys stay
  `<org_id>/events/<event_id>/…` — the event id resolves the group, and the
  three event-image write policies gate on `can_manage_event(e.id)` through it.
- `prayer_requests` has a column-level `select` grant that leaves out
  `author_id`, the same shape as `organizations`: a new column is unreadable to
  clients until it is listed. No client role writes the table; the two prayer
  request routes write it on the service client after sealing the text. The
  operator holds the prayer keys, so database access together with the keys
  still reads every request and can link an anonymous one to its author by
  recomputing the hash; without the keys, a database copy holds neither
  ([`prayer-encryption.md`](prayer-encryption.md)). Rows written before the
  conversion keep plaintext and `author_id` until
  `scripts/encrypt-prayer-requests.mjs` has run.
- `prayer_comments` has the restrictive isolation policy, a client SELECT
  grant and one read policy, which decides every comment whose writer and
  asker the database knows and always applies the request's audience. Who
  reads a private comment written under a hidden name, or posted on an
  anonymous request, depends on hashes only the server can compute, so that
  rule is in `lib/prayer/commentThread.ts`, applied to a service-key read
  limited to requests the request client returned.
- A team's dates (a rolling window or a set block) are one rule held in
  three places: `teamServiceDates()` in `lib/serving/dates.ts` for the
  screens and the two signup routes, its mirror in
  `supabase/functions/_shared/serving-dates.ts` for the reminder job, and
  the date check in `serving_signup_apply()` (`SV006`), which is what holds
  against a request that skips the routes. `serving_signups` has no INSERT
  policy, so the function is the only way a client takes a date. Nothing
  generates one copy from another: `lib/email/layout.test.ts` compares the
  two TypeScript copies on the same inputs, and
  `supabase/tests/serving_team_dates_suite.sql` holds both sides of each
  bound in the function.
- The edge functions' `group_id` / `team_id` bindings are review-enforced:
  `check-service-role-org-scope.mjs` proves each chain names the predicate,
  not that it binds the right variable. `_shared/groups.ts` is a pure
  module with recorded-chain tests for that reason.

- The serving signup write path is a `SECURITY DEFINER` pair
  (`serving_signup_apply` / `serving_signup_create`,
  `20260803010000_serving_signup_rpc.sql`) so the signup + attendee inserts
  commit atomically (CWA-47 / #313). Its org checks — org resolved from the
  `teams` row, every other row asserted to carry it, the
  authenticated wrapper pinned to `app_request_org_id()` — replace RLS
  inside the bodies and are review-enforced: lint check 4 above only proves
  the source mentions `org_id`. Grants and org checks are pinned by
  `supabase/tests/serving_signup_rpc_suite.sql` and the inventory records
  the surface ([service-role-inventory.md](service-role-inventory.md)).
- The per-org daily email send cap is enforced by a `SECURITY DEFINER`
  writer, `email_quota_consume(_org_id, _n)`
  (`20260825000000_org_email_send_caps.sql`, CWA-72 / #365), so the atomic
  reserve-and-check can happen in one `INSERT ... ON CONFLICT ... DO UPDATE
  ... WHERE` statement rather than racing a separate count-then-send.
  Unlike `serving_signup_apply`, there is no row to resolve `_org_id`
  against — `_org_id` is a bare parameter, and EXECUTE is granted to
  `service_role` only (no `anon`/`authenticated` grant), so the only
  callers are server-side paths that already hold a validated `orgId` from
  an anchor they verified themselves — never trusted from the parameter
  alone. `check-service-role-org-scope.mjs` requires the `_org_id`
  argument on every service-rooted `.rpc()` call; where that value comes
  from is review-enforced. Grants and
  cap-boundary behavior are pinned by
  `supabase/tests/org_email_quota_suite.sql`; the inventory records the
  call sites ([service-role-inventory.md](service-role-inventory.md)).
- Usage counts are written by a `SECURITY DEFINER` writer,
  `usage_count_record(_pattern, _kind)` (`20261126000000_usage_counts.sql`),
  because no client role holds a write grant on `usage_counts`. It takes no
  org parameter: the church is `app_request_org_id()`, and a caller with
  none writes nothing. EXECUTE is `authenticated` only. Pinned by
  `supabase/tests/usage_counts_suite.sql`.
- An authenticated member of org A who opens org B's group invite link is
  told the link is for a different account and offered Sign out:
  `group_invite_join()` compares the caller's own org to the invite row's
  and answers `GI001` on a mismatch, the same as a dead link, so nothing
  about org B is confirmed. Session cookies stay host-scoped (no `Domain=`
  widening anywhere in `lib/supabase/{server,client,middleware}.ts`, pinned
  by a regression test), so they are never sent to a subdomain of the
  canonical host.
- Storage **writes** are closed (CWA-57 / #328 — see "Storage tenancy"
  above); signed tokens and the service-role call sites were closed in
  Phase 3 (#212). Group-level scoping of member-facing surfaces: split out
  ahead of Phase 4.
- Storage **reads** are closed too (CWA-59 / #333 — ADR-3 above, as
  revised): both buckets are private and every read mints a signed URL
  through the org-scoped SELECT policies. The remaining storage item is the
  one-time physical re-key of legacy object keys
  (`scripts/rekey-storage-objects.mjs`, #334 / CWA-60), which must run
  before the private flip deploys — an un-rekeyed legacy object is
  unreadable app-wide once reads are RLS-gated.
- The permissive `organizations` SELECT policy is written whole-row, but the
  column privileges beneath it are not: `20260801000002` revoked the
  table-level grant and re-granted a column list, and `20260802000001`
  narrowed `anon` further to `select (id, branding)` — `anon` can no
  longer read `name`; `authenticated` keeps
  `select (id, name, branding)`. Neither role can select `status`,
  `created_at`, or any column a later phase adds — `ADD COLUMN` grants
  nothing, so a new column is unreadable until someone lists it there on
  purpose. An anonymous caller now resolves no org and reads no row at all, so
  the remaining `anon` grant is inert; revoking it is a separate cleanup.
  Remaining gap: `branding` is a single jsonb value, so `reply_to` rides along
  with the three keys the app shell needs; column privileges cannot reach
  inside jsonb, and excluding it needs a SECURITY DEFINER projection.
  Accepted: `reply_to` is an address the org publishes on every outbound
  email.
- **`organizations.status` cuts no access path.** The one place it ever
  gated routing — the custom-domain host resolver — is retired along with
  host routing. What remains is
  unchanged: the `public.org_status` enum (CWA-51; `create type
  public.org_status as enum ('active','suspended')` in
  `20260802000000_org_status_enum.sql`) has exactly one column using it,
  and is an enum rather than a CHECK constraint so `supabase gen types`
  emits a union type — that is what makes the `satisfies readonly
  OrgStatus[]` check in `app/api/platform/organizations/[id]/route.ts` a
  compile-time gate on new labels. `20260731000001_org_helpers.sql` still
  records that `status` is deliberately **not** consulted by either org
  helper, so suspending an org does not cut its members' access;
  `listActiveOrgs()` (`supabase/functions/_shared/orgs.ts`) still skips
  suspended orgs, so a suspended tenant stops receiving reminder email and
  its expired data waits for the first nightly cleanup after it returns; and
  the `/platform` operator surfaces read the column to display it and write
  it to set it, which is reporting and editing, not enforcement.
  Enforcement of a member-facing access cut belongs to Phase 4's suspend
  surface; don't assume it exists until then. Neither `anon` nor
  `authenticated` can even `select` the column (see the column-grant bullet
  above).
- **Supabase Auth's redirect allowlist names the one canonical host.** Auth
  flows (magic links, password resets) redirect through Supabase's
  configured allowlist: `https://<canonical host>/**` plus the localhost dev
  entry, with no wildcard-subdomain or custom-domain entries. That allowlist
  is remote Supabase project configuration owned by the operator/CI per this
  repo's hard database rule — the app never writes it. As defense in depth
  on the app side, the `next` param in `app/api/auth/callback/route.ts` is
  hardened: a sentinel-origin check accepts only single-leading-`/`
  same-origin paths, rejecting `//host`, backslash variants, and any
  scheme-ish prefix (`app/api/auth/callback/sanitize-next.ts`, same
  technique as the login page's `redirect` param).
- **Per-org branding is an injection surface with a named boundary.**
  `organizations.branding` is admin-supplied free text that reaches CSS and
  RFC 5322 headers. The boundary is `HEX` (`lib/contrast.ts`, strict
  `^#[0-9a-fA-F]{6}$`), `CONTROL` (`lib/branding.ts`, C0/C1
  control-character strip), `PLAIN_NAME` (`lib/email/identity.ts`,
  unquoted-atom allowlist with an always-safe quoted-string fallback), and
  `SENDING_DOMAIN` (`lib/email/identity.ts`, the per-org `From:` address
  gate — it validates `org_email_domains.domain`, a different table than the
  other three, and is additionally gated on `status = 'verified'`; anything
  else falls back to the platform address) — validation boundaries, not
  style choices; do not relax them to support richer names or color formats.
  `supabase/functions/_shared/branding.ts` is a deliberate **byte-level
  mirror** of those four `organizations.branding` regexes, since Phase 5
  PR 7 (edge functions cannot import from `lib/`), so a change must land on
  both sides. The edge mirror
  deliberately omits the WCAG 4.5:1 `validateAccent()` contrast gate, which
  is enforced on the write path only (#319).
- **Emailed-link origin is a constant, not per-org data.** Every link the
  platform mails is built on the one canonical host — `siteConfig.url` in
  the app, the `SITE_URL` function secret in the cron edge functions — so no
  admin-supplied value reaches a link origin. Each target route resolves its
  org without the host: `/setup-account`, `/join/family/[token]` and
  `/join/[token]` from the token's row, `/serving/go` and
  `/api/serving/unsubscribe` from the HMAC-validated token, `/serving/**` and `/events` from the signed-in session.
