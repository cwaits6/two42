# Church records

Many churches keep their people in church management software, such as
[Rock RMS](https://www.rockrms.com/). two42 calls this the church's
**records**. A church can connect its records to two42 so its members and
church admins don't have to type what the church already knows. two42 only
ever **reads** from the records, except for sending new people to them, which
a church admin turns on with a key of its own. It works the same for a church
that never connects them.

This document is the design record. **The baseline**, **Copy into two42**,
**Live from the records** and **Sending new people** below are built. The rest is decided but not
built, and each part names its ticket.

## Decisions

### Purpose and direction

- **Why connect.** First, less retyping: names, phones, addresses and
  birthdays the church already has. Second, keeping two42 accurate when the
  church office updates someone.
- **One way only.** Data moves from the records into two42. two42 never
  changes the records. The one exception is
  [Sending new people](#sending-new-people-built): with a church admin's
  opt-in and the person's consent, two42 hands a new person's name, email and
  phone to the church's own intake for its staff to review.
- **The records own identity facts.** Names, contact details and birthdays
  live there. two42 owns everything about how people use two42: what the
  directory shows, events, replies, serving, lessons and funds.

### Scope

| Area | Decision |
|---|---|
| People and their directory details | Now |
| Households, and children without accounts | Now, as suggestions |
| Group rosters | Later: a read-only comparison for a leader, never an automatic change |
| Calendar | Later, shown in two42 only, never copied in |
| Attendance | Never for now: it would mean writing to the records |
| Prayer requests | Never. two42 encrypts them and allows anonymous ones; the records' prayer requests are read by a staff prayer team |
| Giving | Never |
| Serving schedules | Later at most, as a comparison |

### Naming

- The database and code are named after **church records**, not a product:
  `records_connections` and `records_person_links`, each connection with a
  `provider` (`'rock'` today), and `lib/integrations/records/`. Everything
  Rock-specific is in `lib/integrations/rock/`, behind the small
  `RecordsProvider` interface in `lib/integrations/records/types.ts`. A second
  provider adds its own folder and a line in `providers.ts`.
- **Members never see a product name.** A field filled from the records says
  "From your church's records".
- **Church admins do**, because they set it up: **Church settings → Church
  records**, at `/admin/settings/church-records`, where the provider is named
  ("Rock RMS").

### Permissions

- **Each feature documents the exact minimum it needs** from the records, and
  the setup text asks for no more.
- **The read key is always view-only.** It never needs edit or write rights.
- **Writing uses a separate key and role.**
  [Sending new people](#sending-new-people-built) has its own key, on its own
  user and role ([the write key's user and role](#the-write-keys-user-and-role)),
  granted only by churches that turn it on. The read key never gains write
  rights and is never used to write; two42 refuses a write key that is the
  read key. A church that never turns it on is never asked for any write
  permission.

### Two modes (T42-272, T42-274)

A church admin picks one:

- **Copy into two42** (built, T42-272; see [Copy into two42](#copy-into-two42-built)). Values from the records are
  stored in two42's own fields. A nightly job asks the records only for people
  changed since the last run. A church admin can also press **Refresh now**.
  This is what makes the directory fast, searchable and viewable offline.
- **Live from the records** (built, T42-274; see [Live from the records](#live-from-the-records-built)). two42 stores what it needs to
  run: name, sign-in email, phones, gender and photo. Address, birthday,
  anniversary and a child's grade are fetched from the records when a screen
  needs them, only for the people the viewer may already see, and are never
  saved in two42. A church that wants even names kept out of two42 isn't a fit,
  and the setup screen says so.

Switching **from Copy to Live** deletes every value two42 still holds from the
records, after a confirmation that shows how many. Values a member changed in
two42 are theirs and stay. Switching **from Live to Copy** fills the values in.

### Per-field settings

For each field, a church admin chooses:

- **Not from the records:** two42 doesn't touch it.
- **From the records, locked:** shows "Managed by your church", and members
  can't change it.
- **From the records, member can change:** filled from the records. A member's
  edit stops that field updating for that person; it then shows "Changed in
  two42 · Use your church's value".

Rules:

- **Only identity fields can be locked:** name, suffix, title, gender, a
  child's grade.
- **Contact details, birthday, anniversary and photo are always
  member-changeable**, and a member clearing one sticks. In two42 you hide
  something by leaving it out, and a church can't take that away.
- **A clear is remembered while the church's records are connected**
  (maintainer, 2026-11-28): a member's clear of any detail the records can
  supply stays empty whether the field is on or off, and whether or not the
  church had supplied it. Only a real clear counts, a value changed to empty;
  a detail that was always empty isn't cleared. Entering a value again makes
  it the member's own. Clears made before the church connected aren't known,
  so the first copy fills those. A clear made while connected sticks whether
  or not the person is linked yet: before the person is linked, or before
  their household is confirmed (its address and home phone), it is kept as a
  pending clear (`records_pending_person_clears`,
  `records_pending_household_clears`) and carried into the sources as
  `cleared` when the link is written; the household anniversary's clear goes
  straight into `records_household_anniversary`, linked spouse or not.
  Unlinking a person keeps their `cleared` sources as pending clears
  (`records_person_unlinked_keep_clears()`), so linking them again carries
  them back.
  Disconnecting forgets pending clears with the rest. Locked fields (name,
  suffix, title, gender, a child's grade) still take the church's value over a
  clear. A church that never connects its records stores nothing.
- **Values fill in automatically**, and the member gets a one-time notice:
  "Your church filled in some of your details from its records."
- **Preferred name** stays editable. The records' nick name fills it only
  while the member hasn't set one.
- **The sign-in email is never overwritten**, and may differ from the email
  in the records, which is used only for matching.
- **Photos** come from the records and are resized like any upload. A member
  who uploads their own photo keeps it; the records' photo no longer replaces
  it.
- **No email is copied** (maintainer, 2026-11-26). The records' email is used
  only for matching, and two42 keeps one email per person, the sign-in
  address. A separate contact email would be its own ticket.

For each person and field, two42 keeps track of whether the value came from
the records. That is what makes "Use your church's value" and the Copy-to-Live
deletion possible.

### Fields (T42-271)

New for every church, whether or not it connects its records:

- **Gender:** Male or Female, optional but asked during profile setup like any
  other field. Members can filter the directory by it. It is never used to keep
  anyone out of a group.
- **Title** (Dr., Pastor): shown only where formal, on the profile and the
  teacher listing.
- **Suffix** (Jr., III): always part of the name.
- **A child's grade:** stored as the graduation year so it moves up each school
  year. Shown on the household card only, to people who can already see the
  household. Never searchable or filterable, alone or with location.

Not added: middle name, country, campus, and a marital status field ("married"
comes from the household).

Never copied from the records: phone numbers marked unlisted, the "can receive
texts" flag, connection status (member, attendee, visitor), and church-defined
custom fields.

### Households

- Families in the records become **suggestions** to a church admin, never
  applied automatically. In two42, household membership is chosen by its
  members.
- **Children** come over only if a church admin turns on a church-wide switch,
  off by default. Then they are suggested to the household's adults, who add
  them: first and last name, birthday without the year, grade and photo.
- The family's **address and home phone** go to the household. Mobile and
  work phones go to the person.

How it works:

- **The refresh works the suggestions out and stores them.** Each refresh,
  nightly or Refresh now, reads the family of every linked person once
  (`RecordsCopySource.households`, a capability a provider may offer; shared
  code asks for it and never names a provider). From that read it replaces
  the household suggestions, copies confirmed households' address and home
  phone, and updates the suggested children. The church admin's
  **Households** tab reads only two42's database, and the browser sends only
  suggestion ids. A refresh cut short keeps the last refresh's suggestions.
  A key refused a family read ends only the household step: people are still
  copied, and the tab says families couldn't be read. Any other records error
  reading families fails the refresh, like any other.
- **Which household.** A family's household is the one already linked to it;
  else, of its linked people's households not linked to another family, the
  one holding most of them, then the oldest; else a new household named from
  the most common two42 last name among them. Only approved people count, and
  a person counts only in their own primary family.
- **Confirming** (`records_confirm_household()`, all or nothing) moves exactly
  the people the suggestion names, by their household and relationship, and
  links the household to the family, and asks the next refresh to copy the
  people it moved in full: the anniversary is copied only through a spouse
  already in the household, so someone copied before they had one would
  otherwise never bring it in. The anniversary's source belongs to the
  household, so the person who moved brings none with them: the new
  household's own date or clear stands, and a household with no source gets
  a first fill, which keeps a date it entered. Whoever stays behind keeps their
  household with its address, phone, photo, anniversary and the people in it
  without an account; it is never deleted. A suggestion where anyone leaves a
  household they're in is **Check first**, confirmed one at a time; the rest
  are **Ready to confirm**, in bulk. Confirming refuses a suggestion that
  changed since the refresh (anyone moved, unlinked or no longer approved,
  anyone it names given another relationship, the household linked elsewhere
  or holding a primary or spouse it didn't), and
  is refused while a refresh runs.
- **A household changing another way.** Whenever `profiles.family_id`
  changes, the `records_household_changed` trigger resets that person's
  `records_person_state.copied_at` in the same transaction, scoped to the
  profile row's own `org_id`, so the next refresh copies them in full. It
  covers every path: a church admin changing **Household** on a profile,
  **Join this household** and **Add household** (`create_own_household()`) in
  profile setup, a household being deleted (the foreign key sets its people's
  `family_id` to null), a household invite (`/api/family-invites/join`),
  **Add a member** (`/api/household/link-member`), and confirming a household.
  Someone not linked, or never copied, has nothing to reset. Nothing about the
  anniversary is undone first. Its source belongs to the household, so the
  person who moved brings none, `records_anniversary_unlinked()` drops the
  church's source of a household whose last linked spouse left, and the new
  household's own `records_household_anniversary` row, or a first fill that
  keeps an entered date, decides the copy. None of these paths but confirming
  takes the refresh lock; a copy planned before the move read another
  household or none and `records_apply_copy()` refuses it as `stale`. The two
  routes still call `lib/integrations/records/householdMove.ts` on the service
  client after their write; the trigger has already done the reset, so the
  call changes no row.
- **Relationships.** When the family's two adults are married in the records
  and both are linked, one is `primary` (whoever already is, in the household)
  and the other `spouse`. A child in the records becomes `child`. Anyone whose
  `primary` or `spouse` would clash with one the household already has
  becomes `other`.
- **Address and home phone** follow the field settings, always
  member-changeable. Their source is kept per **linked household**
  (`records_household_values`), not per person, so a clear by either adult
  sticks whichever adult the copy reads next. The states are the same as a
  person's: `records` follows the church, `changed` and `cleared` are the
  household's. An address outside the US, or one the household form wouldn't
  accept, counts as empty. While a spouse's own mobile is the household's
  phone, the copy leaves it alone.
- **The anniversary** is the household's, and its source is kept once per
  household (`records_household_anniversary`): the church's value for any
  household with its `primary` or `spouse` linked, confirmed or not, and a
  household's own change or clear while the church is connected, linked
  spouse or not. Only the primary and spouse hold the church's value: each
  linked spouse's records hold their own, so each copy of a spouse reads every
  linked spouse in the household, in the batch or not, and copies the
  anniversary only while their records agree; a spouse whose records have
  none doesn't count, and a linked child, parent or anyone else in the
  household is neither read nor copies it. While they differ, no copy writes
  it, whichever spouse is copied first, and the household keeps what it has.
  A household's clear or change binds everyone in it. A household that never
  set or cleared its anniversary gets the first copy. Once no linked spouse is
  left in the household (unlinked, moved, deleted, or given another
  relationship), a `records` source is dropped, so the date stays as the
  household's own and a spouse linked later gets a first copy that never
  replaces it; a `changed` or `cleared` source stays. The source goes with the
  household and the connection.
- **Children.** While the switch is on, each confirmed household's family's
  children are stored as open suggestions (`records_child_suggestions`), with
  only the fields above and never a birth year. A child already linked to an
  account, or already in the household under the same name, isn't suggested;
  an entry another child was added as doesn't count, so two children of one
  name are both suggested. Accents fold only on Latin letters.
  RLS shows open suggestions only to that household's primary and spouse, and
  only while the switch is on. They add (`records_add_suggested_child()`,
  which writes a child without an account, no birth year) or dismiss
  (`records_dismiss_suggested_child()`); either keeps only the record of the
  decision, so the child isn't suggested again. Disconnecting cascades
  through the household links and deletes those decisions. An added child's photo is
  fetched by the next refresh, stored under the child's own storage key, and
  never replaces a photo the household uploaded. Turning the switch off
  removes every open suggestion and every photo still waiting. Saving the
  switch is refused while a refresh holds its claim, because that refresh
  works from the switch it read when it started.
- Not built: dismissing a household suggestion, unlinking a household, and a
  review list for families missing from the records.

### Links ending, and review

- When a link ends, through unlinking or disconnecting, values already copied
  stay in the profile. Only the link and future updates stop.
- People who become **inactive** in the records, or can no longer be found
  there, go to **Needs review** on the church admin's page. Nothing happens to
  them automatically.

### Elsewhere in the app

- **Caching for offline viewing** (T42-275) on phone, browser and desktop:
  only what the person can already see, cleared at sign-out, expiring after 30
  days, never prayer requests or admin pages.

## The baseline (built)

### For the operator

The integration is off unless `RECORDS_KEY_SECRET` is set: 32 random bytes,
base64. Without it every church records route answers 404 and the settings
page is gone; details already copied keep their labels, and a locked one stays
locked, because the database keeps enforcing the settings it holds. Generate one with `openssl rand -base64 32` and set it in
Production only, like the prayer keys. It can be rotated without any church
admin connecting again: set the old value as `RECORDS_KEY_SECRET_PREVIOUS`,
re-seal the saved keys with `scripts/reseal-records-keys.mjs`, then remove it.
Changing it any other way, or removing the previous secret before the re-seal,
leaves the saved keys unreadable. If the old value is still at hand, set it
again as `RECORDS_KEY_SECRET_PREVIOUS` and run the re-seal, and no church admin
has to do anything; without it, each church admin enters both keys again.
The steps, and what to do if the secret may have leaked, are under **Rotating
the records secret** on the docs site's **Environment variables** page.

### For a church admin

**Church settings → Church records** (`/admin/settings/church-records`).

1. **Connect.** In Rock, add a REST key under Admin Tools › Settings › REST
   Keys, active, on a user made for two42 alone (see
   [Rock RMS](#rock-rms) for the role it needs). Enter the Rock address and
   the key. two42 tries the key on every controller a refresh reads before it
   saves anything, so a missing permission shows now, not at the first
   refresh. The key is never
   shown again; the page shows its last four characters.
2. **Link people.** two42 suggests a person from the records for each approved
   two42 profile without a link. A suggestion shows the person's name in the
   records and which facts agreed, never the records' values. The page is
   built for churches with thousands of people, so every list is searched by
   name and shown 25 at a time:
   - **Ready to link:** the name and an email or birthday agree, with only one
     possible match on each side. Link them all at once, or review the list
     and untick anyone first. two42 sends them 100 at a time, shows its
     progress, and stops at the first batch the server refuses.
   - **Check first:** only the name agrees, or there's more than one possible
     match. Each is linked by hand; a profile with several possible matches
     shows them all to choose from, each with its person id in the records,
     so two records with the same name can be told apart.
   - **No match found:** usually not in the records yet, or spelled
     differently.
3. **Unlink** a person, **change the key**, or **disconnect**. Disconnecting
   removes the key and every link; profiles are unchanged. Connecting a
   different address or provider removes the old links, because a person id
   means nothing in other records.
4. **Households.** When the provider reads families, the page has a
   **Households** tab: the **Suggest children** switch, and the refresh's
   household suggestions under **Ready to confirm** and **Check first**,
   searched by name and shown 25 at a time. See [Households](#households).

### How a match is suggested

- The **last name must agree**, and the first name must agree with the
  records' first or nick name (case, accents and punctuation ignored). An email
  alone is never a suggestion: people in one household often share an address.
- A **birthday that disagrees** rules a person out. A birthday missing on
  either side says nothing.
- A suggestion can be **linked in bulk** only when an email or birthday also
  agrees and neither side has another candidate. Others carry "Check in Rock
  RMS first" and are linked one at a time.
- Only people the provider marks **linkable** are offered. For Rock that means
  living Person records that aren't Inactive, never a business or nameless
  record.
- When a link is confirmed, the server reads those people again and refuses
  any pair that no longer meets the rule, so a browser can't link a pair the
  server wouldn't suggest.

### What is read and stored

| | Read from the records | Stored in two42 |
|---|---|---|
| Connect | One person id, to prove the key works | Provider, address, sealed key, its last 4 characters, who connected and when |
| Suggest | People with the church's last names: id, names, email, birthday, and what decides whether they're linkable | Nothing |
| Link | The same, for the chosen ids | Profile id, the person's id in the records, who linked and when |
| Copy | See [Copy into two42](#copy-into-two42-built) | The copied values in the profile, and where each came from |

Values read to suggest or link are held in memory for one request. Nothing
read from the records is ever logged. The baseline requests no phone,
address, family, group or giving data; copying reads listed phones.

### Where it lives

- `lib/integrations/records/` — provider-neutral: `types.ts` (the
  `RecordsProvider` interface), `providers.ts`, `address.ts` (which addresses
  may be called), `safeFetch.ts` (the only way a key leaves two42),
  `crypto.ts` (sealing the key), `match.ts` (suggestions), `store.ts` (the two
  tables, service key only), `errors.ts`, `http.ts` and `enabled.ts`.
- `lib/integrations/rock/` — `client.ts` (read-only v1 REST calls) and
  `provider.ts` (Rock as a `RecordsProvider`).
- `app/api/admin/church-records/` — the church admin's routes.
- `app/admin/settings/church-records/` — the page.
- `supabase/migrations/20261202000000_church_records_connection.sql` —
  `records_connections`, `records_person_links` and
  `records_save_connection()`. No client role has any privilege on either
  table or the function; see `docs/security/service-role-inventory.md` ("Lib
  helpers").
- `supabase/tests/church_records_suite.sql` — the database's half of the
  boundary.
- For copying: `supabase/migrations/20261209000000_church_records_copy.sql`
  (the settings, sources, person state and refresh tables, the two
  service-role functions and the member-edit triggers), with
  `supabase/tests/church_records_copy_suite.sql`; the shared code in
  `supabase/functions/_shared/` (`records-*.ts`, `rock-client.ts`,
  `rock-copy.ts`, `name-case.ts`, `phone.ts`), which the `lib/` files
  re-export; `supabase/functions/refresh-church-records/`; and
  `lib/integrations/records/` `refresh.ts`, `photo.ts`, `settings.ts`,
  `labels.ts` and `profileRecords.ts`.
- For households: `supabase/migrations/20261210000000_church_records_households.sql`
  (the children switch, household links, household sources, household and
  child suggestions, their functions and the household member-edit trigger),
  with `supabase/tests/church_records_households_suite.sql`;
  `_shared/records-households.ts` (the pure planners), `_shared/rock-households.ts`,
  `_shared/address-case.ts`; `app/api/admin/church-records/households/`,
  `RecordsHouseholds.tsx` and `householdLists.ts`; and
  `components/household/SuggestedChildren.tsx`.
- For live details: `supabase/migrations/20261211000000_church_records_live.sql`
  (the mode, `records_save_mode()`, the count, the guards and
  `records_live_hide()`), with `supabase/tests/church_records_live_suite.sql`;
  `lib/integrations/records/live.ts` and `livePlan.ts`,
  `lib/integrations/rock/live.ts`, `app/api/directory/live/`,
  `app/api/admin/church-records/mode/`, `RecordsMode.tsx`, and
  `components/directory/liveDetails.ts` and `LiveDetailsContext.tsx`.

Outside these paths, three kinds of code import it: the link on Church
settings; the pages and forms that show a detail's records state
(`app/profile/page.tsx`, `app/profile/setup/`, `app/admin/members/[id]/page.tsx`,
`app/admin/families/HouseholdsManager.tsx`, `components/profile/` and
`components/household/`); and name saving everywhere, because
`lib/sanitize.ts` and `lib/nameField.ts` use `_shared/name-case.ts`. Removing
the integration keeps `name-case.ts`.

### Baseline decisions

- **The key is sealed by the server** with AES-256-GCM, under a key derived
  per church and provider from `RECORDS_KEY_SECRET`, the way prayer request
  text is. Not Supabase Vault: the app reads Vault nowhere else, and a sealed
  column with no client grants keeps the key out of every client role's reach
  without a new definer function.
- **Addresses.** Only an `https` origin on a public host name or public
  address: private, loopback, link-local, shared, benchmarking, documentation,
  multicast and reserved ranges are refused, and so is any IPv6 literal.
  Because DNS can point a public name at a private address, `safeFetch()`
  checks every address the name resolves to and refuses before the key is
  sent, and the address it checked is the one it connects to. In the app
  (Node) the check runs in the connection's `lookup`. In the edge functions it
  resolves the name once, refuses unless every answer is public, opens the
  socket to a checked address and does TLS under the name: the Supabase Edge
  Runtime doesn't implement `lookup` on `node:https`. It also refuses
  redirects, gives up after 10 seconds and stops reading past 5 MB.
- **The one exception is the test run.** The Playwright suite reads a fake
  church records server on the machine it runs on. The guard connects to
  `127.0.0.1` instead of resolving the name only when all of these hold, read
  when the request is made, not when the app was built: `NODE_ENV` is `test`;
  none of `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `DENO_DEPLOYMENT_ID`,
  `SB_EXECUTION_ID` or `SB_REGION` is set; `RECORDS_TEST_PROVIDER_HOST` names a
  host under `.test`, a top-level domain reserved for testing that no public
  DNS answers; and the request is to exactly that host. A deployment runs with
  `NODE_ENV=production` and its platform's variables, so setting
  `RECORDS_TEST_PROVIDER_HOST` there changes nothing. Everything else is
  unchanged for that host: `https` only, no redirects, the same time and size
  limits, and a literal local address is still refused, so the start-up check
  in the refresh function still passes. `safeFetch.test.ts` and
  `records-fetch_test.ts` hold a production process to refusing, on both
  transports.
- **A connection has an id that changes with the records it points at.**
  Saving runs in one transaction (`records_save_connection()`): a new key for
  the same records keeps the id and the links; another provider or address
  replaces the row, so the links go with the old id. Links are written under
  the id they were checked against, so a save that lands while an admin is
  linking makes the links fail rather than file them under other records.
- **Bulk linking is checked by the server.** More than one pair at a time is
  accepted only if every pair is a suggestion the server itself would mark
  confirmable in bulk, worked out again from the records. When a last name has
  more people than two42 reads, its pairs are never bulk-confirmable, since a
  competing candidate may be unread. Last names are looked up in the spellings
  matching treats as equal (`O'Brien` and `OBrien`, `Smith-Jones` and `Smith
  Jones`).
- **Person ids are text** in `records_person_links.external_person_id`,
  because providers differ in what an id looks like. Rock's is a number,
  stored as its digits.

## Copy into two42 (built)

T42-272. A church admin chooses a setting for each field under **What two42
copies** on the church records page; linked people's values are filled in
and kept up to date.

### How it works

- **Settings** (`records_field_settings`): one row per field the church fills,
  `locked` or `member`; no row is *Not from your church's records*. Field names
  are two42's: `name` (first and last), `suffix`, `title`, `gender`,
  `phone_mobile`, `phone_work`, `birthday`, `anniversary` (the household's;
  see [Households](#households)),
  `photo` and `grade` (the person's own household member row). The preferred
  name follows `name`, and is never locked. Turning a field off removes its
  `records` and `changed` sources, so its values become ordinary two42 data,
  but keeps each `cleared` one with the church's value forgotten. Turned on
  again as member-changeable, a member's clear stays empty in copy mode and
  hidden in live mode, and a changed value needs no source to survive, since
  a first fill never replaces what a member entered; an empty one does.
  Turned on again as locked (`name`, `suffix`, `title`, `gender` or `grade`),
  the field takes the church's value wherever the church has one, over a
  clear or a change, and its source is `records` again. Any change asks
  the next refresh to copy everyone in full. A save is refused while a refresh holds
  its claim, because that refresh works from the settings it read when it
  started.
- **Where each value came from** (`records_field_values`): per linked person
  and field, `records`, `changed` or `cleared`, with the church's last value.
  It goes with the link, so unlinking or disconnecting leaves the values as
  ordinary data, and live mode (T42-274) can find what to remove. A linked
  household's address and home phone keep theirs in `records_household_values`
  and its anniversary in `records_household_anniversary`. Rows of
  `records_field_values` with `field = 'anniversary'`, from before the
  anniversary was kept per household, are no longer read or written; a later
  migration drops them.
- **Member edits** are marked by `BEFORE UPDATE` triggers on `profiles`,
  `family_units` and `family_members`, so every screen that saves a profile
  counts: an edit is `changed`, a clear `cleared`, the church's own value
  `records` again (which is all **Use your church's value** does). A clear is
  written as a `cleared` source even with none there yet, and with the field
  off; the household anniversary's whether or not a spouse in the household is
  linked. It is an upsert, so it lands whether it commits before or after a
  church admin's field-off delete of that source. Before the person is linked,
  or the household confirmed, a clear is a pending clear instead, and the
  `records_pending_clears_carry()` trigger turns it into a `cleared` source
  when the link is inserted. The member-edit trigger takes the person's
  `records_person_lock()` before checking for the link, as the link does
  before it is written, and `records_confirm_household()` locks the household
  row before linking it, so a clear and a link in the same moment always see
  each other. Re-entering a value drops the pending clear. A
  locked value is kept, not refused, because every profile form sends each column.
  Only a signed-in person's write counts; the refresh writes as the service
  role.
- **The rules** for one person's copy are `planPersonCopy()` in
  `supabase/functions/_shared/records-copy.ts`:
  - Locked: two42 holds the church's value, an empty one included.
  - Member-changeable, first fill: an empty two42 value is filled. One the
    member already entered is kept and marked `changed`, with the church's
    value offered back. Turning a field on never replaces what a member
    entered.
  - Member-changeable, `records`: follows the records, a removal included.
  - `changed` or `cleared`: left alone; only the church's value is updated.
  - Preferred name: filled from the nick name only while empty, and not when
    the nick name is the first name.
  - Values are normalized the way the forms save them (names cased, phones
    E.164), so saving an unchanged form isn't an edit. A value the forms
    wouldn't accept counts as empty.
  - Photo: downloaded only to fill an empty photo, or to follow a new one while
    `records`. Stored at `<org>/profiles/<profile>/records-photo.jpg` in the
    avatars bucket, never linked to the church's server. A member's own upload
    is another address, marked `changed`, so it is never replaced.
- **Refresh** (`refreshOrg()` in `_shared/records-refresh.ts`): nightly in the
  `refresh-church-records` edge function and on **Refresh now**. It claims the
  church's refresh so two never overlap, reads every link's existence and
  status by id for **Needs review**, then copies linked people never copied and
  people changed since the last mark, 50 at a time, within a time budget,
  people never copied first. Each
  copy goes through `records_apply_copy()`, which writes nothing if the
  member's values changed since they were read, or if the profile is now
  linked to someone else. A refresh that runs out of
  time marks the people it didn't reach to be copied in full next time, and
  still moves the mark on. Details are read only for those
  people; existence and status are read for everyone linked, because a
  person deleted or merged in the records leaves no change to find.
- **Needs review**: linked people who are inactive (or deceased, or not a
  person record) or can't be found. Nothing happens to them; they aren't
  copied while listed.
- **Last refreshed** is written only when a refresh finishes; a failed one
  releases its claim and leaves it as it was. A photo the records can't serve
  right now (no answer, a timeout, a 5xx or a 429) fails that person's copy, so
  they are tried again; a photo the records have no usable copy of is
  skipped.
- **The one-time notice**: set when a copy first fills a value, shown on
  **My profile** until the member selects **Got it**, never again. It links to
  each filled detail the member can change; the anniversary's link opens the
  Household tab. A linked person's grade is on no member's form.
- **Labels on every form that edits a copied detail**: **My profile**, the
  setup steps, the household edit sheet (a household manager reads the
  sources of the people they can edit), the household's anniversary (everyone
  in the household reads its source) and the church admin's member and
  household pages. When the sources can't be read, the page shows its error
  state rather than a form that would offer a locked detail.
- **Providers.** Copying is the optional `copy` capability of
  `RecordsProvider`; the shared code asks whether a provider has it and never
  names one. Each provider also describes its own connect step. The nightly
  function finds a provider's copy source in `_shared/records-providers.ts`.
- **One source for both runtimes.** The edge function can't import `lib/`, so
  the code both run (the Rock client, the address check and `safeFetch()`, key
  sealing, name casing, the copy rules and the refresh) lives in
  `supabase/functions/_shared/`, and `lib/` re-exports it
  (`allowImportingTsExtensions` lets `lib/` import modules that import each
  other with `.ts`). The phone normalizer can't be shared as code, so
  `_shared/phone.ts` uses the same libphonenumber-js release, and both are held
  to `_shared/phone-fixtures.ts`. A key sealed by the app is opened in both
  runtimes' tests (`_shared/records-crypto-vector.ts`).

### What is read

| | Read from the records | Stored in two42 |
|---|---|---|
| Refresh, every linked person | Id, record type, record status, deceased | Why they need review, and since when |
| Refresh, changed people | Ids and modified times of people and phone numbers changed since the mark | The mark |
| Copy | Names, nick name, title, suffix, gender, birthday, anniversary, graduation year, photo id; listed mobile and work phones; the names of title and suffix values | The copied values, where each came from, the church's last value |
| Photo | The photo, resized by the records to 400 pixels | The photo, in two42's storage |
| Refresh, households | Each linked person's family id; each family's active members, whether each is an adult and married; the family's home address; adults' listed home phones | The household suggestions, which households are linked to which family, the household's copied address and home phone and their source |
| Refresh, children (switch on) | Each child's first and last name, birth month and day, graduation year and photo id; never the birth year | Open suggestions with those fields; for a decided child only the decision |

Never copied: email (used only for matching), the texting flag, connection
status and the church's own fields. Unlisted phones can arrive with a person's
phone numbers and are dropped as they are read, never stored or copied.
Address and home phone go to the household, never to the person.

### For the operator

Set `RECORDS_KEY_SECRET` in the edge function secrets as well, the same value
as the app's (and `RECORDS_KEY_SECRET_PREVIOUS` while rotating it), and schedule `refresh-church-records` nightly (no migration
does), off the hour so the scheduled-jobs check, which doesn't know the job,
doesn't count its responses: see the docs site's **Edge functions** page. Before it opens a key the
function checks the runtime refuses a request to a loopback address, and stops
with a 500 if it doesn't.

It runs on the Supabase Edge Runtime, hosted or the CLI's, with no version to
pin: it needs `Deno.connect` and `Deno.startTls`, which the Deno 2.1 line the
runtime is built on has. Schedule it only after a first call on the hosted
project has passed that check and refreshed at least one connected church,
with nothing under `failed` and that church's **Last refreshed** moving to
the time of the call. The check alone refuses loopback before any connection
opens, so it doesn't exercise `Deno.connect` or `Deno.startTls`; with no
church connected yet, wait to schedule it until one is. The **Edge
functions** page says how to make that call and read the answer.

### Still open

- **A phone removed in the records** without any other change to the person
  is seen only when the person next changes, since a deleted phone number row
  leaves nothing changed to find.
- **Photos on a real Rock.** Rock serves photos only through its image
  handler, which follows Rock's own photo security rather than the REST key.
  Where Rock doesn't let a request without a sign-in see a photo, two42
  counts it as skipped. Check on a real install.
- **The hosted Edge Runtime**: the loopback check passes on the CLI's Edge
  Runtime (1.78.1 and 1.79.1) and awaits a first call on the hosted project;
  the time a first copy of a large church takes.

## Live from the records (built)

T42-274. A church admin chooses **Live from your church's records** under
**How two42 uses your church's records** on the church records page.

### How it works

- **The mode** is `records_org_settings.mode`, `copy` (the default, and what
  no row means) or `live`. It belongs to the church, like the field settings
  it qualifies, so it survives reconnecting. The field settings still say
  which fields come from the records; the mode says whether the live-only
  ones are copied or read live.
- **Live-only fields** are a person's `birthday`, a household's `anniversary`
  and `address`, and a child's `grade` (`LIVE_ONLY_FIELDS` in
  `_shared/records-copy.ts`, `records_live_only_field()` in SQL). Everything
  else a church copies, names, phones, gender and photo, is copied as before.
- **Switching** goes through `records_save_mode()`, refused while a refresh
  holds its claim. **Copy → Live**, in one transaction: every live-only value
  whose source is still `records` is cleared from two42 (birthday, the
  person's own grade row, a household's anniversary while its source is the
  church's and someone in it is linked, a linked household's address), its
  source is removed, the church's last value is forgotten on the sources
  members changed or cleared, and open child suggestions lose their birthday
  and grade. The confirmation's count is `records_live_copied_count()`, one
  per value. Values a member changed stay
  theirs. A child already added from a suggestion holds no source, so their
  details are ordinary two42 data and stay, like values left after a link
  ends. **Live → Copy** asks the next refresh to copy everyone in full, and
  the admin's page starts **Refresh now**; households and children are read in
  full every refresh already. A child added while live was added with no
  birthday or grade, and the refresh never writes an added child's details,
  so after the switch they stay empty until the household enters them.
- **Never stored.** The refresh, nightly and **Refresh now**, reads the mode
  inside its claim and plans no live-only field (`storedFields()`), copies no
  household address, and suggests children with names and photo only. Under
  that, `records_live_value_guard`, `records_live_anniversary_guard` and
  `records_live_child_guard` refuse, in
  live mode, any source of a live-only field that is `records` or keeps a
  church value, and any suggested child with a birthday or grade. Every copy
  of one of these fields writes its source in the same call, so a write path
  that forgot live mode fails rather than storing anything.
  `supabase/tests/church_records_live_suite.sql` checks no such value is
  stored after the switch.
- **Reading them.** The directory layouts ask `liveDirectoryOn()` (no provider
  call; a church whose connection reads as none, or as a provider that can't
  show details live, answers off before the mode is read, and a request with
  no org answers off; a church whose org lookup, connection or mode can't be
  read answers on, so its request below shows the
  details as unavailable; two42 can't tell a never-connected church apart
  without the read that failed); only when it is on does the directory's client make one request to
  `GET /api/directory/live` per directory open, shared by all five tabs.
  `readLiveDirectory()` reads the people and households the viewer may see
  through the viewer's own RLS-scoped `profiles_directory` and
  `families_directory_full`, then, on the service client filtered on the
  request's `app_request_org_id()`, only those people's links and sources.
  `planLiveRequest()` decides each detail by the copy rules applied at read
  time: a value the member entered or changed in two42 is theirs, a cleared
  one stays hidden, and only an empty one with no source of its own is the
  records'. The provider is asked once, for exactly those ids, with the key
  of the connection the links were read under: a connection replaced in
  between leaves the records unreachable for that request. The answer is
  normalized as the copy would store it (`formDate()`,
  `householdChurchValues()`), merged into the rows the cards and lists already
  read (`applyLiveDetails()`), so live and copied details render through one
  path. Grades are fetched only for children added from a suggestion while
  the church suggests children: a linked person's own grade row is on no
  directory screen.
- **Field settings gate it.** Only a live-only field the church turns on under
  **What two42 copies** is read live; one set to "Not from your church's
  records" is neither read nor marked live on the admin's page. A suggested
  child's birthday and grade are the exception: like the copy, they follow
  **Suggest children**, not the field settings.
- **Hiding.** A live value is never in two42 for a member to leave out, so
  `records_live_hide()` records a `cleared` source instead: a member's own
  birthday, or, for a household's primary or spouse, its address and
  anniversary, the anniversary once for the household. The directory reads
  the anniversary from every linked spouse's records and shows it only while
  they agree, as the copy does. **Don't show** and **Show again** are on the member's own entry
  and household in the directory. A clear made in live mode stays the
  member's if the church switches back to copy.
- **Not reachable.** When the provider fails, or the key can't be opened,
  every detail that would have come from it shows "Not available right now";
  the rest of the directory is unaffected. The people and the families are
  read apart, so when only one half fails (a key whose role can't view
  Groups, say) only that half's details are unavailable. When two42's own reads
  fail (the org lookup, the connection, the mode, the directory, the sources), or
  the request itself fails, the answer is `LIVE_UNAVAILABLE`: each entry and
  both lists say their details from the records aren't available, rather than
  showing none. The log line carries the error's kind only.
- **Never cached.** The route answers `Cache-Control: private, no-store` and
  is dynamic, the browser fetches it with `cache: "no-store"`, and the
  provider's requests are `no-store`. Nothing is kept server-side. Caching on
  the person's device is T42-275, not built.
- **Providers.** Live is the optional `live` capability of `RecordsProvider`
  (`RecordsLiveSource.details()`); shared code asks `liveSourceOf()` in
  `lib/integrations/records/providers.ts`, which also needs `copy`, since
  switching back fills the details in through it.
  Rock's is `lib/integrations/rock/live.ts`.

### What is read

| | Read from the records | Stored in two42 |
|---|---|---|
| Directory, live | For the visible linked people and added children: birth month and day, anniversary date, graduation year; never the birth year. For the visible linked households: the home address | Nothing |
| Refresh, live mode | As in copy mode | Only what live mode keeps: names, phones, gender, photo, and suggested children's names and photo |

Requests per directory open, from the code: `ceil(P/50)` People requests for P
people, and when any household's address is due, one DefinedValues lookup
plus `ceil(F/50)` Groups and `ceil(L/50)` Locations requests for F households
and L home locations. For 200 people and 80 households: 4 + 1 + 2 + 2 = 9,
run as two parallel chains. `lib/integrations/rock/live.test.ts` pins this.

### Still open

- **Measured on a real Rock.** The request count above comes from the code;
  how long a directory open takes against a real Rock, and how a large church
  fares, is still to measure on Rock's public demo.
- **Other screens.** Group Home's "this week" list, the contact card download,
  the profile page's directory preview and the church admin's member page show
  two42's stored values only in live mode.

## Sending new people (built)

People often join a church's groups in two42 before the church office has
them in its records. A church admin can let two42 hand those people to the
church's own intake, for the church's staff to review. two42 never creates or
changes a record itself: once the office adds the person, they are linked like
anyone else, through the suggestions and an admin's confirmation.

### How it works

- **Off by default.** It is off until a church admin turns it on, under
  **Church records**, **People**, **Send new people to Rock RMS**, with a
  second key of its own (the **write key**) and where in the records new
  people go. While it is off, two42 stores no write key, asks for no write
  permission, and shows nobody the box. Turning it off removes the write key
  and every consent not yet sent; disconnecting the records, or connecting
  other records, does the same.
- **Saving checks it.** two42 checks that where new people go exists and is
  active, and that the write key holds W1 and W2 below, without sending
  anyone. It can't check W3, which Rock checks only when a send starts. A
  refusal names what is wrong: the key or a permission, or an unknown
  destination.
- **The person consents.** On **Set up your account** and on profile setup's
  **Contact** step, a box reads **Share my details with [church]'s office**,
  using the church's name, unticked. It shows only while the church has
  sending on, and at profile setup only to someone who isn't linked and wasn't
  already sent. A box ticked at sign-up shows ticked at profile setup, and can
  be unticked there. Unticked sends nothing. Unticking is kept, so a sign-up
  consent written after it, or a send queued before it, does nothing; ticking
  the box again at profile setup sends. Once a send has started it can't be
  withdrawn: unticking then says the details may already be on their way, and
  setup finishes.
- **What is sent: name, email and phone, nothing else.** The first and last
  name as saved at profile setup, the sign-in email, and one phone: the
  mobile, or the home phone if there is no mobile. Never a preferred name,
  birthday, address, work phone or anything about the household.
- **When.** On the server, after profile setup is saved, and after the answer
  goes back to the person, so a slow or refusing records system never holds
  up setup. Consent at sign-up is saved then, and sent at profile setup,
  because the phone isn't known before.
- **Once.** Each person is sent at most once
  (`records_intake_requests`, one row per person): a second save or a retry
  sends nobody. A linked person is never sent: linking someone removes a
  consent of theirs not yet sent, so nothing waits for them, and keeps a send
  already started, sent or failed. A failed send is recorded and
  **never retried**, because a timeout can follow a send the records already
  took. A send is queued with the acceptance profile setup saved, and goes only
  if that acceptance is still current and sending hasn't been turned off and on
  since.
- **What the admin sees.** How many were sent and how many couldn't be, how
  many two42 couldn't record an outcome for (a send started over ten minutes
  ago with no result, never retried), and why the newest send since the
  setting was saved failed. A failure is logged
  with a fixed message and ids only, never the person's details or the
  records' answer.

### What is stored

| Table | Holds |
|---|---|
| `records_intake_settings` | One row per church while sending is on: the write key sealed with `RECORDS_KEY_SECRET` under its own label (so it can't open as the read key, nor the read key as it), its last four characters, the destination's id and name, who turned it on and when. Goes with the connection |
| `records_intake_requests` | One row per person: consented, withdrawn, sending, sent, or failed and why, with its times and the setting and acceptance a send must match. No details |

No client role can read or write either table; server code writes them with
the service key after a church admin check, or for the person's own row from
their own session. `records_intake_consent()`, `records_intake_accept()`,
`records_intake_withdraw()` and `records_intake_claim()` store nothing while
sending is off (a withdrawal is kept either way) and never accept or claim a
linked person
(`supabase/migrations/20261212000000_church_records_intake.sql`). The
`records_intake_link_cleanup()` trigger, after a link is inserted, deletes
that person's `consented` row in the link's church
(`supabase/migrations/20261214000000_church_records_intake_link.sql`). A
consent written at the same moment can't slip past it: a link and a
`consented` row both take the person's `records_person_lock()` before
checking for the other, and `records_intake_consent_guard()` stores no
`consented` row for a person already linked, so whichever commits second sees
the first and no linked person holds a consent
(`supabase/migrations/20261215000000_church_records_household_anniversary.sql`).

### Each provider's own way

Sending is an optional `intake` capability on `RecordsProvider`
(`lib/integrations/records/types.ts`): the provider's setup wording,
`destinations()`, `checkDestination()` and `submitNewPerson()`. Shared code
asks for `provider.intake` and offers nothing for a provider without it. For
Rock it starts a workflow type the church picks; see
[the write key's user and role](#the-write-keys-user-and-role).

## Rock RMS

### API facts

- **v1 REST with a REST key, not v2.** v2 needs Rock 17 or later and a grant on
  each REST controller, and its ad-hoc search needs "Unrestricted Read", which
  skips Rock's own entity security. v1's `GET` needs only View on the
  controllers it reads. Revisit when most churches run Rock 17 or later.
- The key goes in the `Authorization-Token` header. v1 is OData v3, with no
  default page size, so every list asks for a page size.
- Record types and statuses are defined values whose ids differ between
  installs, so they are looked up by Rock's stock Guids: Person record type
  `36CF10D6-C695-413D-8E7C-4546EFEF385E`, Inactive record status
  `1DAD99D5-41A9-4865-8366-F269902B80A4`.
- `ModifiedDateTime` is in the church's own time zone, so the refresh's mark
  is Rock's own latest `ModifiedDateTime`, never two42's clock, and is checked
  against `yyyy-MM-ddTHH:mm:ss[.fffffff]` before it goes into a filter.
- Phone types are defined values: mobile
  `407E7E45-7B2E-4FCD-9605-ECB1339F2453`, work
  `2CC66D5A-F61C-4B74-9AF9-590A9847C13C`. `PhoneNumber.IsUnlisted` marks a
  private number, which is dropped when read; `IsMessagingEnabled` (the texting
  flag) is never requested. `Gender` is 0 unknown, 1 male, 2 female.
- Group member status is 0 inactive, 1 active, 2 pending; only active
  family members count. For later work: a leader is a member whose
  `GroupTypeRole.IsLeader` is true.
- Families: a person's family is `Person.PrimaryFamilyId`. Adults and children
  are told apart by `Person.AgeClassification` (1 adult, 2 child), which Rock
  works out from family roles and age, so no role ids are needed. Married is
  marital status `5FE5A540-7D9F-433E-B47E-4229D1472248`; the home address is
  the family's location of type `8C52E53C-2A66-435A-AE6E-5EE307D9A0DC`,
  preferring the mailing one; the home phone is type
  `AA8732FB-2CEA-4C76-8D6D-6AAA2C6A4303`.

### The REST key's user and role

Recommended setup, following [Permissions](#permissions):

- A **dedicated user** for two42's REST key, used for nothing else.
- In a **dedicated security role** that has **View** on only the REST
  controllers two42 reads, and **no edit or write permission** anywhere.
  The read key needs no edit or write permission at all.

The controllers, from the requests the code makes
(`supabase/functions/_shared/rock-client.ts`, `rock-copy.ts` and
`rock-households.ts`, and `lib/integrations/rock/live.ts`, every one a `GET`).
Live details read no controller the list didn't already have:

| REST controller | Read for | Requests |
|---|---|---|
| **People** | Connecting, suggesting, linking, copying, review, live details | `GET /api/People` with `$select` of the fields in the tables above |
| **DefinedValues** | Connecting, record type and status, phone types, the names of titles and suffixes, and the home location type for live addresses | `GET /api/DefinedValues` by Guid or id, `$select=Id,Guid` or `Id,Value` |
| **PhoneNumbers** | Connecting, copying phones, families' home phones, and finding people whose phones changed | `GET /api/PhoneNumbers` by `PersonId`, `$select=PersonId,Number,CountryCode,IsUnlisted,NumberTypeValueId`; or by `ModifiedDateTime` then `Id`, `$select=PersonId,Id,ModifiedDateTime` |
| **Groups** | Connecting, and each family's home address, copied or live | `GET /api/Groups` by `Id`, `$expand=GroupLocations&$select=Id,GroupLocations/LocationId,GroupLocations/GroupLocationTypeValueId,GroupLocations/IsMailingLocation` |
| **GroupMembers** | Connecting, and who is in each family | `GET /api/GroupMembers?$filter=(GroupId eq …) and IsArchived eq false&$select=GroupId,PersonId,GroupMemberStatus&$orderby=Id`, paged |
| **Locations** | Connecting, and the address itself, copied or live | `GET /api/Locations` by `Id`, `$select=Id,Street1,Street2,City,State,PostalCode,Country` |

For families, People is also read by `Id` with
`$select=Id,PrimaryFamilyId`, and for the family's members
`Id,AgeClassification,MaritalStatusValueId,RecordTypeValueId,RecordStatusValueId,IsDeceased`,
adding `FirstName,LastName,BirthMonth,BirthDay,GraduationYear,PhotoId` only
while the church suggests children. Live details read People by `Id` with
`$select=Id,BirthMonth,BirthDay,AnniversaryDate,GraduationYear`, and a
family's home address the way households do (`lib/integrations/rock/live.ts`).
`BirthYear` is never requested.

Photos aren't read through the REST API: Rock has no endpoint for them. They
come from `GetImage.ashx?id=<PhotoId>&maxwidth=400&maxheight=400&format=jpg`,
which never reads the REST key, so two42 doesn't send it there. The role needs
nothing for photos; Rock's own photo security decides whether one is given.

To set it up in Rock:

1. Under Admin Tools › Settings › Security Roles, add a role, such as
   "two42 read-only", with no members but the user below.
2. Under Admin Tools › Settings › REST Controllers, open **People**,
   **DefinedValues**, **PhoneNumbers**, **Groups**, **GroupMembers** and
   **Locations** in turn, and on each, under Security, allow **View** for the
   role. Grant nothing else, and no **Edit**
   or **Administrate**.
3. Under Admin Tools › Settings › REST Keys, add a key, active, on a new user
   for two42 alone, and add that user to the role.
4. Clear Rock's cache under Admin › System Information › Clear Cache. Rock
   applies role and permission changes only after its cache is cleared.

Rock refuses a key without a controller's permission with 401, the same as a
wrong key, so connecting tries every controller. A key refused by only some is
told which, such as "The key's role can't view Groups. Add View on Groups to
its role."; a key refused by all is told Rock didn't accept it. The provider
names the controllers on `RecordsError.missing`, and the shared message only
lists them.

On Rock's public demo, a key whose user had no role was refused with 401, and
adding the user to **RSR - Staff Workers** was enough. That role grants far
more than two42 needs, so don't use it for a real church: on a fresh Rock 18.4.1
a key in it could create a person and start a workflow over REST. The Rock
runner proof (`.github/workflows/rock-runner-proof.yml`) puts its read key in a
role with View on only People, Groups, GroupMembers, PhoneNumbers, Locations and
DefinedValues, and every read the church records tests make succeeds while both
writes it tries are refused. That shows the minimum above is enough; whether
each permission is needed is still to be checked by removing them in turn. Each
later feature adds the controllers it reads to this list.

### The write key's user and role

Only for a church that turns on [sending new people](#sending-new-people-built).
A church that doesn't is never asked for any of this, and the read key's role
above stays exactly as it is.

two42 starts a **workflow type the church picks**, with the person's details
as the workflow's attribute values, through
`POST api/Workflows/WorkflowEntry/{WorkflowTypeId}`. It never files a
connection request: a Rock connection request needs a Person already
(`ConnectionRequest.PersonAliasId` is required), and someone new has none. It
never creates or changes a Person either; the church's workflow decides how
the person enters Rock.

The write key needs exactly these, from the requests in
`lib/integrations/rock/intake.ts`:

| # | Permission | Used for | Requests |
|---|---|---|---|
| W1 | REST Controllers › **Workflows** › the action `POST api/Workflows/WorkflowEntry/{WorkflowTypeId}`: **Edit** | Sending: starting the workflow for a new person, and the check at save | `POST /api/Workflows/WorkflowEntry/<id>?FirstName=…&LastName=…&Email=…&Phone=…`, no body; and at save `POST /api/Workflows/WorkflowEntry/0`, which Rock refuses with 401 without W1 and otherwise answers with nothing started, since no type has id 0 |
| W2 | REST Controllers › **WorkflowTypes**: **View** | Finding and saving the workflow only: Find workflow types, and the check at save. Sending doesn't use it | `GET /api/WorkflowTypes?$select=Id,Name,IsActive`, by `Id` at save |
| W3 | The chosen **workflow type** › Security: **View** | From Rock 20.0.12 on, Rock checks it before starting a workflow from REST (`CanLaunchWorkflowType`); Rock 19.x doesn't check it | Rock answers 401 without it, which two42 records as a failed send and names on the page |

Nothing else: no Edit on any other action or controller, no People or
Person access, no Administrate. Rock checks W1 before it looks up the type,
so saving proves W1 and W2 without starting anything. W3 is checked by Rock
only when a workflow starts, so a key missing it saves but its first send
fails, and the page says so. Rock added that check in 20.0.12, so earlier
versions, such as 19.x, need only W1 and W2. Grant W3 anyway, so sending keeps
working after an upgrade.

The values go in the request's query string, because that is where Rock reads
them, so they can appear in the Rock server's own web logs. IIS logs the query
string by default: before turning sending on, remove the URI Query field from
the Rock site's IIS logging, and from any proxy in front of it, and confirm
with a test person that the name and email no longer appear. Rock records the
write key's user as the workflow's initiator.

To set it up in Rock:

1. Under Admin Tools › Settings › Security Roles, add a role, such as
   "two42 send new people", with no members but the user below.
2. Under Admin Tools › Settings › REST Controllers, open **Workflows**, and
   under its actions open `POST api/Workflows/WorkflowEntry/{WorkflowTypeId}`;
   under that action's Security, allow **Edit** for the role. Then open
   **WorkflowTypes** and, under Security, allow **View** for the role. Grant
   nothing else.
3. Under Admin Tools › Settings › Workflow Configuration, add a workflow type
   for new people, such as "New people from two42", active, with four
   attributes whose keys are exactly `FirstName`, `LastName`, `Email` and
   `Phone` (text). Give it your own activities for staff to review the person
   and decide how they enter Rock, and make sure it is persisted (Automatically
   Persisted, or an activity that saves it), so staff can find it. Under the
   workflow type's Security, allow **View** for the role.
4. Under Admin Tools › Settings › REST Keys, add a second key, active, on a
   new user for this alone, and add that user to the role. Don't reuse the
   read key's user.
5. Clear Rock's cache under Admin › System Information › Clear Cache. Rock
   applies role and permission changes only after its cache is cleared.
6. In two42, under Church records, **Send new people to Rock RMS**, press
   **Turn on**, paste the key, press **Find workflow types** and choose it, or
   enter its id, and **Save**.

The minimum comes from Rock's source (below) and was checked on Rock 19.3.4
by removing each of W1, W2 and W3 in turn; see
[Checked against a real Rock](#checked-against-a-real-rock). W3's removal is
still to be checked on a Rock 20.x.

### Checked against a real Rock

On 2026-11-21 the client and matching code ran against Rock's public demo
(`rock.rocksolidchurchdemo.com`, Rock 19.3.4), with a key made for the test:

- Connecting, the Guid lookup, the last-name and id filters (including a name
  with an apostrophe) and the field names all worked as written.
- A key with no role got 401, which two42 reports as a key Rock didn't accept.
  A host that isn't Rock got 404.
- Businesses and REST key users were left out by the record-type filter.
- Matching on real data behaved as designed: email or birthday matches could be
  linked in bulk, a name-only match needed checking, and a wrong birthday ruled
  a person out.
- The demo has no inactive or deceased people, so leaving those out is checked
  only by the filter Rock accepted, not by watching one excluded. Pending people
  (status "Pending") are suggested; only Inactive is left out.

On 2026-11-27 the write key was checked on the same demo (Rock 19.3.4) by
removing each permission in turn, clearing Rock's cache after each change:

- **W1 removed:** Save was refused, and a send was recorded as couldn't send.
  The person's sign-up still completed.
- **W2 removed:** Find workflow types and Save were refused. Sending still
  worked.
- **W3 removed:** not checked. Sending worked even with an explicit Deny on
  the workflow type for the role, since 19.3.4 predates
  `CanLaunchWorkflowType`.
- Role and permission changes took effect only after Admin › System
  Information › Clear Cache.

The demo resets nightly and its admin login is shared, so it is for manual
checks only, never for automated tests. Before turning this on for a church,
connect it to that church's Rock and check a suggestion end to end.

### Tested on every pull request

The Playwright suite connects a church to a fake Rock and runs the whole
feature through two42's own Rock code: connecting, suggestions and linking,
choosing what is copied, Refresh now and the nightly refresh function,
household and child suggestions, a child's photo, live directory details and
sending a new person. The fake (`e2e/records-providers/server.mjs`) replays
what a real Rock answered to each of those requests and nothing else; a
request it has no recording for fails the test, naming the method and path.

The recordings (`e2e/records-providers/rock/recordings/`) come from the Rock
runner workflow, which installs Rock on a GitHub runner, seeds the test church
in `e2e/records-providers/rock/fixtures.mjs`, makes the specs' calls and
uploads the answers. It is dispatched by hand, needs no secrets, and never
runs on a pull request. `e2e/records-providers/rock/record.sh` records again
in one command; do it when a request two42 makes of Rock changes or
`rock-version.txt` moves. The recordings hold no key, no header and no row
that isn't a fixture's. Nothing automated touches Rock's public demo or a
church's Rock.

What this proves is that two42's requests and its reading of the replies
agree with the Rock version recorded. It doesn't prove a newer Rock answers
the same; that needs a new recording.

### Still open

- **W3 on Rock 20.x:** removing View on the chosen workflow type should make
  a send fail from 20.0.12 on. Check it once a Rock 20.x is available.
- **Family roles:** Rock's Adult and Child roles are configurable per install;
  two42 reads `AgeClassification`, which Rock works out from them, rather than
  role ids. Check its values on a real family.
- **Families on a real Rock:** that v1 honours `$select` on the expanded
  `GroupLocations`, and that the expand needs no grant on the GroupLocations
  controller. A key whose role lacks Groups, GroupMembers or Locations copies
  people and reports households unavailable.
- **Partial dates:** Rock stores birth month, day and year separately, so a
  birthday without a year works. Anniversaries need checking on a real install.
- **Large churches:** suggestions read people by last name, 15 names per
  request and up to 2,000 people per group of names. A church of about 2,000
  needs some 65 requests the first time; sending a few at once would cut that.
  Families are read in full on every refresh, since a change to a family's
  address or members leaves nothing changed on its people: about four
  requests per 50 families, plus the members' pages.

### Sources

- Rock API introduction and the v2 recommendation:
  <https://community.rockrms.com/documentation/supporting-rock/data/api/intro-to-the-rock-api>
- REST keys: <https://community.rockrms.com/documentation/supporting-rock/data/api/rest-keys>
- Securing the API (v1 defaults, v2 controller grants):
  <https://community.rockrms.com/documentation/supporting-rock/data/api/secure-the-api>
- Rock source, <https://github.com/SparkDevNetwork/Rock>:
  `Rock.Rest/Filters/AuthenticateAttribute.cs` (the `Authorization-Token`
  header), `Rock.Rest/ApiController.cs` (OData v3, no default page size),
  `Rock/SystemGuid/DefinedValue.cs` (record type and status Guids).
  For sending new people: `Rock.Rest/Controllers/WorkflowsController.Partial.cs`
  (`WorkflowEntry`: attribute values from the query string, nothing started
  for a missing or inactive type, View on the type checked before a start),
  `Rock.Rest/Filters/SecuredAttribute.cs` (Edit for a `POST`, checked on the
  action before it runs, 401 when refused) and `Rock/Model/ConnectionRequest.cs`
  (`PersonAliasId` required).

## Planning Center

Not built. This section records how two42 would read a church's
[Planning Center](https://www.planningcenter.com/) People, so the second
provider can be planned: connecting and linking is T42-330, copying is
T42-331.

Everything here was read from what Planning Center publishes, on 2026-12-11:
its developer documentation, its People API reference for version
`2026-10-05`, and its terms. No call was made with a church's account, because
two42 has no Planning Center account yet. Each example reply is **from the
documentation, not yet recorded**; [Still open](#still-open-for-planning-center)
lists what to try once an account exists. Links are in
[Sources](#planning-center-sources).

### Planning Center API facts

- One fixed host for every church: `https://api.planningcenteronline.com`,
  People under `/people/v2`. A church has no address of its own.
- Replies follow JSON:API: `data`, `included` for anything asked for with
  `include`, `links.next` and `meta.total_count` on a list
  ([JSON-API](https://api.planningcenteronline.com/docs/overview/json-api)).
- Every request is made as one Planning Center user and can see and do only
  what that user can
  ([Getting started](https://api.planningcenteronline.com/docs/overview/getting-started)).
- Every request must carry a `User-Agent` naming the application and a way to
  reach it, or it may be answered 403
  ([Authentication](https://api.planningcenteronline.com/docs/overview/authentication)).
- Versions are dates. Send `X-PCO-API-Version: 2026-10-05` on every request;
  a date between two versions resolves to the earlier one
  ([Versioning](https://api.planningcenteronline.com/docs/overview/versioning)).
  The Developer Terms (section 12) ask for a pinned version in production.
- Times are returned in UTC, `YYYY-MM-DDTHH:MM:SSZ`. A filter given a date
  with no time is read in the church's own time zone; one given a full time is
  taken as written
  ([Dates & times](https://api.planningcenteronline.com/docs/overview/dates-times)).
- A person's page in Planning Center is
  `https://people.planningcenteronline.com/people/AC<id>`, the `links.html` of
  the documented Person example
  ([Webhooks](https://api.planningcenteronline.com/docs/overview/webhooks)).

### 1. Connecting

**Recommended: OAuth, with one two42 application.** The terms leave no other
choice for an application more than one church uses.

- **Personal access token.** An id and secret a user makes in their own
  account, sent with HTTP Basic. It fits `RecordsCredentials` and
  `RecordsConnectStep` as they are, and it is not allowed: "If more than one
  Customer uses your app, you must use OAuth", and an application offered to
  more than one church "must not ask for, receive, store, or use PATs from any
  of those Customers"
  ([Developer Terms](https://www.planningcenter.com/developer-terms), the
  short version and section 4.A;
  [Terms of Service](https://www.planningcenter.com/terms), section 1.E).
- **OAuth 2.0, authorization code.** The church admin is sent to Planning
  Center, approves, and comes back with a code two42 exchanges for tokens.
  two42 never sees a password or a key, which section 5 of the Developer
  Terms requires.

How OAuth works here, from
[Authentication](https://api.planningcenteronline.com/docs/overview/authentication):

- **Registering.** The operator signs two42 up for its own Planning Center
  organization and creates one OAuth application at
  <https://api.planningcenteronline.com/oauth/applications>. Only an
  Organization Administrator can create one. The one client id and secret
  serve every church; a separate application per church is forbidden, and
  separate ones for staging and development are allowed (Developer Terms 2.C
  and 4.B). The registration's name, description, redirect addresses and a
  monitored technical contact must be kept current (4.C).
- **Scopes.** One scope per product. two42 asks for `people` and nothing
  else. There is no read-only scope: what the token may do is whatever the
  approving user may do in People.
- **The least a church grants.** The church admin approves as a Planning
  Center user whose People permission is **Viewer**, the lowest of the
  three. A Viewer can view information and cannot add people; editing people
  is marked "Available depending on settings" for a Viewer, so a church may
  have allowed it
  ([Permissions in People](https://help.planningcenter.com/en/136861-permissions-in-people.html)).
  With no read-only scope, a Viewer's token may therefore be able to change
  a person. That two42 never writes rests on two42 sending only `GET`
  requests with these tokens, not on the permission; the permission only
  limits what a mistake or a stolen token could do. The connect step should
  name the Viewer permission, the way Rock's says what its key's role may
  view. Which setting lets a Viewer edit, and whether a Viewer is given every
  field two42 copies, are [still open](#still-open-for-planning-center).
- **The steps.** Send the browser to
  `https://api.planningcenteronline.com/oauth/authorize` with `client_id`,
  `redirect_uri`, `response_type=code`, `scope=people`, a `state` tied to the
  church admin's session and church, and a PKCE `code_challenge` (recommended
  for an application that keeps a secret). Exchange the `code` at
  `https://api.planningcenteronline.com/oauth/token` from the server.
- **Tokens.** The access token lasts 2 hours and goes in
  `Authorization: Bearer`. A refresh returns a new access token **and a new
  refresh token**. A refresh token is honoured for 90 days after its access
  token was issued, so a church whose connection is not used for 90 days has
  to approve again; the nightly refresh keeps it alive.
- **Ending it.** `POST /oauth/revoke` with the refresh token ends both
  tokens. A church can also revoke two42 from its own side at any time
  (Developer Terms 11.C); the next request is then refused, with the error
  hint `CAPUCHIN` for a revoked token or `BABOON` for an expired one
  ([Errors](https://api.planningcenteronline.com/docs/overview/errors)).
- **Checking the connection.** `GET /people/v2/me` returns the approving
  person, and `GET /people/v2` the church (`name`, `time_zone`). With no
  address to tell churches apart, the church's Planning Center id is what a
  connection is, and what decides whether reconnecting keeps the links.

The token reply, from the documentation, not yet recorded:

```json
{
  "access_token": "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  "token_type": "bearer",
  "expires_in": 7200,
  "refresh_token": "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  "scope": "people",
  "created_at": 1469553476
}
```

What `RecordsCredentials` and `RecordsConnectStep` need to become is under
[Changes needed to the shared types](#changes-needed-to-the-shared-types).

### 2. Terms

**Recommended: go ahead. The terms allow it, with duties the build tickets
have to carry.** The governing documents are the
[Developer Terms](https://www.planningcenter.com/developer-terms) and the
[Terms of Service](https://www.planningcenter.com/terms), both last updated
2026-12-03.

- **Allowed.** "You can build apps on the Planning Center API and charge for
  them so long as you follow these Developer Terms" (the short version and
  section 3.A). Access is free today, with 60 days' notice before any fee
  (3.C).
- **Reading and copying a church's people** is allowed "only as authorized by
  the Customer, or by the user who connected your Application within that
  user's permissions, and only to provide the features of your Application
  that were requested" (8.A). Connecting, and choosing which fields are
  copied, is that authorization. The same section forbids selling the data,
  using it for advertising, profiling or building datasets, combining it
  across churches, training a model on it, and moving a church's data away
  from Planning Center without the church's direction. two42 does none of
  these.
- **No listing or review.** Neither document describes an approval step
  before an application may be offered. The Terms of Service say "We do not
  review or approve each use of Customer Data by an Application" (12.B).
  Planning Center may name an application in its integrations directory
  (10.D); nothing requires asking to be listed.

Duties that change the design:

- **Delete within 30 days of a connection ending** (11.C): when a church
  disconnects, revokes two42, or the approving user loses access, or Planning
  Center suspends or revokes two42's access (11.A), two42 must stop reading
  at once and delete what it received within 30 days, unless the
  church approves again in that time or agrees in writing to two42 keeping
  it. Today a value copied from the records stays as ordinary two42 data when
  a link ends ([Links ending, and review](#links-ending-and-review)).
  **Recommended:** for this provider, ending the connection clears every
  value whose source is still the records, the links and the open
  suggestions, the way switching Copy to Live already clears live-only
  values; a value a member has since changed is the member's own and stays.
  Unlinking one person has to clear that person's values the same way, or
  keep their sources until the connection ends: today the sources go with
  the link, so a person unlinked before the church disconnects would keep
  copied values nothing could find later. Turning a field off leaves the
  same gap: it removes the field's `records` sources and keeps the values as
  ordinary two42 data ([How it works](#how-it-works)), so for this provider
  it has to clear those values too, or keep their sources until the
  connection ends.
  The other option is asking each church for written leave to keep copied
  values, which is a step few would take and two42 would have to keep proof
  of.
- **A clear way to disconnect**, and stop reading when it is used (4.C).
  Disconnect already exists; it must also revoke the tokens.
- **Tokens encrypted at rest**, never in logs or addresses (6.A). The sealed
  key column already does this for a key.
- **Tell Planning Center within 48 hours** at `security@planningcenter.com`
  if a token or the client secret is exposed (6.C). This belongs in the
  operator's notes.
- **Name the services that hold the data** to the church, and bind them to
  the same limits (8.A), and keep a privacy policy that says what is read,
  how long it is kept and how to ask for deletion (8.B).
- **Rate limits** are to be read from the reply headers, never hard-coded,
  and a 429 obeyed for as long as `Retry-After` says (7).
- **The name.** two42 may say it "works with Planning Center". It may not
  use the name or marks in its own name, logo or domain, imply endorsement,
  or copy the look of Planning Center's screens (10.B, 10.C).
- **Planning Center may end access** for any reason (11.A), and that is not
  an outage. An outage (a timeout, a 5xx, a 429) fails the way an
  unreachable Rock does: nothing changes in two42 and the church admin is
  told. A suspension or revocation ends the authorization, so it follows the
  30-day rule above: reads stop at once, the church admin is told, and
  copied values are cleared after 30 days unless the church approves again
  in that time. The provider tells the two apart by the token: a request
  refused as unauthorized whose token refresh is also refused means the
  authorization has ended; anything else is an outage. Planning Center also
  emails notice of a suspension or revocation to the application's technical
  contact when it can (11.B), so that address has to be one the operator
  reads. What a revoked token's request and refresh return is
  [still open](#still-open-for-planning-center).

One clause for the maintainer to read rather than this document to settle:
10.A says the "Planning Center IP" may not be used "to create a product that
competes with Planning Center". It is written about marks, text and designs,
not about data read through the API.

### 3. Finding and linking people

- **By last name:** `GET /people/v2/people?where[last_name]=<name>`. A
  `where` is an exact match that ignores case; a trailing `%25` matches the
  start of a value. No way to ask for several last names in one request is
  documented, so it is one request per name. `where[search_name]` exists and
  its matching is not described.
- **By id:** `GET /people/v2/people/<id>`. `where[id]` is listed as a filter
  taking one value; whether it takes several is
  [still open](#still-open-for-planning-center), and decides what `findByIds`
  costs.
- **Only what matching needs:** `fields[Person]` limits the attributes
  returned. Without it a Person arrives with every attribute the user may
  see, `medical_notes` among them, so every request two42 makes names its
  fields. The email for matching is `primary_email_address`, which is only
  returned when asked for this way, or the person's `emails` with `primary`.

How Rock's linkable test maps:

| two42 needs | Rock | Planning Center |
|---|---|---|
| Not inactive | Record status is not Inactive | `status` is `active`; `inactivated_at` is null |
| Living | `IsDeceased` is false | No attribute on a Person. A household's people can be filtered `without_deceased`, so a deceased person is marked somewhere the reference doesn't show |
| Not a business | Record type is Person | No record type. Every Person is a person |
| Why inactive | Not read | `inactive_reason`, a church-defined text |
| Membership | Connection status, not read | `membership`, a church-defined text. Not needed for linking and not read |

**Recommended:** linkable is `status` equal to `active`, provided the first
test with an account shows a person marked deceased is always inactive. If
they are not, deceased has to be read another way before linking is built.

Two things Rock doesn't have: `child` (true or false) on every Person, and
merges. `GET /people/v2/person_mergers` lists `person_to_keep_id` and
`person_to_remove_id`, so a link to a merged-away person could follow the
person kept, where today a vanished id only ends the link.

A Person, from the documentation's webhook example, not yet recorded, cut to
the attributes two42 would ask for:

```json
{
  "data": {
    "type": "Person",
    "id": "125587227",
    "attributes": {
      "anniversary": null,
      "avatar": "https://avatars.planningcenteronline.com/uploads/initials/K.png",
      "birthdate": null,
      "child": false,
      "first_name": "Kid",
      "gender": null,
      "graduation_year": null,
      "inactivated_at": null,
      "last_name": "222",
      "nickname": null,
      "status": "active",
      "updated_at": "2023-06-19T14:50:30Z"
    },
    "links": {
      "self": "https://api.planningcenteronline.com/people/v2/people/125587227",
      "html": "https://people.planningcenteronline.com/people/AC125587227"
    }
  }
}
```

Source: the
[Person reference](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/person),
[JSON-API](https://api.planningcenteronline.com/docs/overview/json-api), and
for `person_mergers` the
[OpenAPI document](https://api.planningcenteronline.com/people/v2/open_api/2026-10-05).

### 4. Copying details

One request returns people with their phones, title, suffix and households:
`GET /people/v2/people?include=phone_numbers,name_prefix,name_suffix,households`.

| `RecordsCopyPerson` | Planning Center | Notes |
|---|---|---|
| `id` | Person `id` | |
| `firstName` | `first_name` | `given_name` is a separate legal first name, not read |
| `lastName` | `last_name` | |
| `nickName` | `nickname` | |
| `title` | `name_prefix`, its `value` | Church-defined text |
| `suffix` | `name_suffix`, its `value` | Church-defined text |
| `gender` | `gender`, a text | Its values aren't listed. `Male` and `Female` map; anything else is null |
| `mobile` | PhoneNumber with `location` `Mobile` | `country_code`, `national`, `e164` and `number` are all given; `primary` picks one of several |
| `work` | PhoneNumber with `location` `Work` | The same. `Mobile` and `Home` appear in the documentation's examples; `Work` is assumed |
| `birthday` | `birthdate`, `YYYY-MM-DD` | Whether a birthday can lack a year is still open |
| `anniversary` | `anniversary`, `YYYY-MM-DD`, on the Person | The same |
| `graduationYear` | `graduation_year` | `grade` and `school_type` are also given |
| `photo` | `avatar`, an address on `avatars.planningcenteronline.com` | A person with no photo still has one, a picture of their initials under `/uploads/initials/` |

Not held by Planning Center:

- **An unlisted flag on a phone.** Every PhoneNumber is copyable or none is;
  there is nothing to drop as it is read.
- **A texting flag.** Nothing to leave out.
- **A record type.** See [Finding and linking people](#3-finding-and-linking-people).
- **A photo id or a resized photo.** The photo is an address on another
  host. `photo()` would fetch that address, so the host has to be one two42
  allows, and two42 has to tell the initials picture from a real photo and
  resize the result itself.

Still never copied: emails (matching only), `medical_notes`, `membership`,
permissions, custom fields (`field_data`) and notes.

Source: the references for
[Person](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/person),
[PhoneNumber](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/phone_number),
[NamePrefix](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/name_prefix)
and
[NameSuffix](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/name_suffix).

### 5. Changes since the last refresh

**Recommended: filter on `updated_at` each night, as Rock's refresh does. No
webhooks at first.**

- `GET /people/v2/people?where[updated_at][gt]=<mark>&order=updated_at`
  returns people changed since the mark, oldest first. The mark is a full
  UTC time, so the church's time zone never enters into it and
  `RecordsChanges.cursor` holds it as it is.
- People and phones share one mark, as in Rock's refresh: the latest
  `updated_at` in either list, asked for before either is read
  (`order=-updated_at&per_page=1` on each). Both lists are then read from
  the previous mark in the same run. A mark taken from what a read returned
  could pass a change the other list hasn't given up yet; a phone changed
  without moving its person's `updated_at` is the case.
- Times are whole seconds, so several people can share the mark's own time,
  and `gt` would skip any of them not yet read. The next read has to take in
  the mark's time again, as Rock's does with `ge`, and copy everyone at that
  time again, already read or not: a person changed twice in one second
  keeps the same id and the same time, so nothing tells the second change
  from the first. Only a read that stopped partway through one time carries
  on from the last id read, as Rock's does, and that needs `order` to take
  `id` as a second attribute and a filter on `id`. Whether the filter takes
  `gte`, and whether `order` takes a second attribute, isn't in the pages
  read; if there is no `gte`, filter `gt` one second before the mark.
- Don't count through the changes with `offset`. The list is ordered by the
  value that is changing and the paging promises no snapshot: a person
  already read who changes during the run moves to the end, everyone not yet
  read moves up one place, and the next `offset` skips one of them for good,
  since their time is behind the new mark. A person deleted during the run
  does the same. Ask for each page from the last time read with `offset` 0
  instead, skipping those already read at that time; someone who changes
  mid-run is then read twice and nobody is passed over. Only a single time
  that fills more than a page is left, and there a count can't be trusted:
  one person leaving that time and another arriving keeps the total the
  same while shifting who sits at each `offset`. Carry on from the last id
  read within that time, which needs `order=updated_at,id` and a filter on
  `id`; whether either is accepted is
  [still open](#still-open-for-planning-center). If they aren't, count
  through that one time with `offset`, then read its ids once more from
  `offset` 0 (`fields[Person]=id`) and compare the two lists; if they
  differ, read the time again, and don't store a mark past that time until
  two reads agree. A run that stops early stores the last time it finished,
  not the mark.
- Phone numbers have their own `updated_at` and their own list,
  `GET /people/v2/phone_numbers?where[updated_at][gt]=<mark>`, as Rock's do.
  It is read by the same rules as the people list: the mark's own second
  over again, every phone at that time copied again, and pages asked for by
  time.
  Households can be filtered on `updated_at` too. Addresses cannot.
- Whether changing a phone, a household or a title moves the person's own
  `updated_at` isn't stated. Until it is tested, read phones as their own
  list and households in full, as the Rock refresh does, and read each
  linked person's title and suffix in the nightly check that they exist,
  which costs no more requests with `include=name_prefix,name_suffix`.
  Renaming a title in the church's list is a change to the NamePrefix, not
  the person, so it may need that pass whatever the test shows.
- A deleted phone number is in no list of changed phones. If deleting it
  moves the person's `updated_at`, the person is copied again and the number
  goes; if it doesn't, the number stays until the person next changes, which
  is where Rock's refresh stands today
  ([Still open](#still-open)). In that case read the phones of everyone
  linked alongside the nightly check that they exist. Whichever it is, test
  that deleting a linked person's only phone removes the copied number.
- A deleted or merged-away person is in no list of changes. The pass that
  checks every linked person still exists (`presence()`) finds them: read
  everyone 100 at a time with `fields[Person]=status`.

Webhooks: a subscription is one address for one event name, belongs to the
user who made it, and delivers only what that user may see; an OAuth
application can make one for the approving user, and no scope is needed. A
delivery is signed with `X-PCO-Webhooks-Authenticity` (HMAC-SHA256 of the
body), retried up to 16 times over about five days, and the subscription is
turned off after that or on a 410. The one event name the documentation shows
is `people.v2.events.person.updated`; the full list is
`GET /webhooks/v2/available_events`, which needs an account.

Why not yet: a delivery carries the whole Person, every attribute including
`medical_notes`, where a request can name the few fields two42 copies. It
needs a public address taking signed posts for every church, and a secret
kept per subscription. The nightly pass over every linked person is needed
with or without them. The Developer Terms ask for webhooks "instead of
frequent polling" (7); one filtered request a night is not that. Revisit if
churches ask for changes sooner than the next morning.

Source: [Webhooks](https://api.planningcenteronline.com/docs/overview/webhooks),
[Dates & times](https://api.planningcenteronline.com/docs/overview/dates-times),
the
[WebhookSubscription reference](https://api.planningcenteronline.com/webhooks/v2/documentation/2022-10-20/vertices/webhook_subscription).

### 6. Households and children

Planning Center has households, and they differ from Rock's families in ways
`RecordsHouseholdSource` has to allow for:

| `RecordsHouseholdSource` | Planning Center | Difference |
|---|---|---|
| `familyOf()`: one family id per person | `include=households` on people, or `GET /people/v2/people/<id>/households` | A person can be in **more than one** household |
| `RecordsFamily.id` | Household `id` | |
| `RecordsFamily.members` | `GET /people/v2/households/<id>/people?filter=without_deceased,non_pending`, or `include=people` | A membership can be `pending` (unverified) and is left out |
| `RecordsFamilyMember.adult` | Person `child` is false | The membership's `household_role` is `adult`, `other_adult`, `parent_guardian` or `child_or_dependent` |
| `RecordsFamilyMember.married` | The person's `marital_status`, a church-defined text | No fixed value means married |
| `RecordsFamily.address` | None on a household | Addresses belong to people: `location` (`Home`), `primary` |
| `RecordsFamily.homePhone` | None on a household | A person's PhoneNumber with `location` `Home` |
| `RecordsChild` | A member whose `child` is true: `first_name`, `last_name`, `birthdate`, `graduation_year`, `avatar` | The birth year arrives with `birthdate` and is dropped as it is read |

A household also names a `primary_contact_id`.

**Recommended:**

- **One household per person:** the household the person is the primary
  contact of; otherwise their only household that isn't pending; otherwise
  none, so a person in several households with no claim on one is left for
  the church admin rather than guessed.
- **A child** is a Person whose `child` is true. It is one flag kept by
  Planning Center, where roles are set per household and a person can hold a
  different one in each.
- **The household's address** is the primary contact's `Home` address,
  preferring the one marked `primary`; the home phone is the primary
  contact's `Home` number.
- **Married** is `marital_status` equal to `Married`, ignoring case, and
  false for anything else, until a real church's values are seen.

Households get their own ticket, after copy; the copy ticket already expects
one.

Source: the references for
[Household](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/household),
[HouseholdMembership](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/household_membership),
[Address](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/address)
and
[MaritalStatus](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/marital_status).

### 7. Live details

**Recommended: copy only at first. Leave `live` off this provider until one
test is run.**

The limit is 100 requests per 20 seconds **per authenticated user**
([Rate limiting](https://api.planningcenteronline.com/docs/overview/rate-limiting)).
Under OAuth that user is the one who approved the connection, so each church
has its own allowance, and it is shared between everything two42 does for
that church: members opening the directory, the nightly refresh, a church
admin linking people.

A directory page asks for the birthdays of the people on it and the addresses
of their households. That is workable only if a list of ids can be read in
one request (`where[id]` with several ids, plus `include=addresses`). If it
can, a page costs one or two requests. If it can't, a page of 50 people costs
50 requests, half the allowance, and two members opening the directory in the
same 20 seconds use all of it. Reading everyone and keeping the answer would
fit the limit and is not live: live details are never stored.

`live` is optional on `RecordsProvider`, and shared code offers nothing for a
provider without it, so leaving it off needs no change.

### 8. Sending new people

Three things in Planning Center could receive a new person:

- **Creating a Person**, `POST /people/v2/people`. Needs Editor or above. It
  adds a profile at once with nobody reviewing it and nothing to find a
  person already there, so it can make a duplicate.
- **A workflow card**, `POST /people/v2/workflows/<id>/cards` with a
  `person_id`. This is Planning Center's workflow, and it only takes a person
  who already has a profile, so it would need the first option before it.
- **A form submission**, `POST /people/v2/forms/<id>/form_submissions` with
  `person_attributes` (`first_name`, `last_name` and at least one email).
  Planning Center looks for a profile with that name and email and makes one
  only when there is none. The form's own notifications go to the church's
  staff, and a form can start a workflow card itself. A form cannot be made
  through the API; the church makes it.

**Recommended: a form submission to a form the church admin picks.** It is
the church's own way of taking in a new person, it finds an existing profile
instead of duplicating it, and its staff are told through the form they
already watch. It maps onto `RecordsIntake`: `destinations()` is
`GET /people/v2/forms`, `checkDestination()` is `GET /people/v2/forms/<id>`
(`active`, not `archived`, `can_manage`), `submitNewPerson()` is the post.

It differs from Rock's workflow in three ways the build has to state plainly:

- **It can add a profile.** `RecordsIntake` says sending "never changes a
  record". Here a person the church doesn't have gets a profile with their
  name and email. Nothing on an existing profile changes when only a name and
  an email are sent.
- **The phone.** A phone number sent as an answer to a form's phone field is
  added to a new profile at once; for an existing profile Planning Center
  emails the person a link to confirm it first. Recommended: send the name
  and email only, and leave the phone out until that email has been seen.
- **There is no separate write key.** The approving user must have People
  permission of Editor or above and manage the form, and the same `people`
  scope covers reading and writing. Recommended: reading stays on the Viewer
  who connected, and sending is a second approval by a user who is an Editor
  and manages the form, kept as its own tokens. That keeps the reading
  tokens as weak as the church can make them. It does not by itself stop
  them writing, since a church may let a Viewer edit people: two42 sends
  only `GET` requests with them. Whether one application can hold two users'
  approvals for one church at once is
  [still open](#still-open-for-planning-center).

Source: the references for
[FormSubmission](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/form_submission),
[Form](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/form)
and
[WorkflowCard](https://api.planningcenteronline.com/people/v2/documentation/2026-10-05/vertices/workflow_card),
and
[Permissions in People](https://help.planningcenter.com/en/136861-permissions-in-people.html).

### 9. Limits and paging

- **The limit:** 100 requests per 20 seconds per authenticated user by
  default, 75 for a request whose `offset` is above 30,000. One endpoint may
  set its own, and limits may change without notice.
- **Every reply** carries `X-PCO-API-Request-Rate-Limit`,
  `X-PCO-API-Request-Rate-Period` and `X-PCO-API-Request-Rate-Count`. two42
  reads these and slows down before the limit; it never hard-codes the
  numbers.
- **A 429** carries `Retry-After` in seconds. two42 waits that long. Nothing
  in the church records code reads `Retry-After` today, and `RecordsFailure`
  has no kind for it: the one place a 429 is handled, a photo, reports the
  records as unreachable.
- **Paging:** `per_page` from 1 to 100, 25 when not given; `offset`;
  `links.next` and `meta.total_count` on each page.

A 429, from the documentation, not yet recorded:

```text
HTTP/2 429
x-pco-api-request-rate-count: 118
x-pco-api-request-rate-limit: 100
x-pco-api-request-rate-period: 20 seconds
retry-after: 19
```

```json
{
  "errors": [
    {
      "code": "429",
      "detail": "Rate limit exceeded: 118 of 100 requests per 20 seconds"
    }
  ]
}
```

What that means, at 100 people a page with their phones, titles, suffixes and
households included:

| | 2,000 people | 20,000 people |
|---|---|---|
| Reading everyone once | 20 requests, inside one allowance | 200 requests, two allowances, so at least 20 seconds |
| Checking every linked person still exists | The same 20, with `fields[Person]=status` | The same 200 |
| A nightly refresh with few changes | A page or two of changes | The same |
| Photos | One request each to the photo host, whose limit isn't documented | The same |
| Suggestions by last name | One request per last name | One request per last name |

A full refresh of a large church fits, because the allowance is the
church's own and everyone can be read 100 at a time. Two things to plan for:

- **Suggestions.** At one request per last name, 1,000 last names take 1,000
  requests, over three minutes at the limit. Reading everyone with only the
  matching fields is 20 requests for a church of 2,000 and 200 for one of
  20,000. Recommended: read by last name when there are fewer names than
  pages, and read everyone otherwise, storing nothing either way.
- **Above 30,000 people** the stricter limit applies to the later pages. A
  refresh never gets there, because it asks for each page from the last time
  read with `offset` 0, as in
  [Changes since the last refresh](#5-changes-since-the-last-refresh). A
  read of everyone does the same: order by `updated_at` rather than counting
  past 30,000. If one time holds more than 30,000 people, as after a bulk
  import, starting again returns the same people: carry on from the last id
  read if `order` and the filter allow it, and otherwise count on through
  that one time at the stricter rate.

Source: [Rate limiting](https://api.planningcenteronline.com/docs/overview/rate-limiting)
and the
[OpenAPI document](https://api.planningcenteronline.com/people/v2/open_api/2026-10-05)
(`per_page`, 1 to 100, 25 by default).

### 10. Testing

What is published:

- "You can access the full API on the free subscription tiers, and also add
  sample data for you to work with"
  ([Getting started](https://api.planningcenteronline.com/docs/overview/getting-started)).
  The organization the operator makes to hold the OAuth application can be
  the test church.
- One organization may not keep more than one free account
  ([Terms of Service](https://www.planningcenter.com/terms), section 3.F), so
  there is one test church, not one per run.
- The reference shows a create for everything a seed needs but a form:
  people, emails, phone numbers, addresses, households and their
  memberships, inactive reasons, titles and suffixes, marital statuses,
  workflows and their cards. Forms have no create.
- Only an Organization Administrator can delete a profile
  ([Permissions in People](https://help.planningcenter.com/en/136861-permissions-in-people.html)).
- Developer access carries no fee today (Developer Terms 3.C).

**Recommended:** the same pattern as Rock's
[fake built from recorded replies](#tested-on-every-pull-request): seed one
test church in two42's own Planning Center organization, record the replies
to two42's requests, and replay them on every pull request. Nothing automated
calls Planning Center on a pull request. Two differences from Rock: the test
church is one long-lived account rather than a fresh install, so the seed has
to be safe to run again; and recording needs a secret, a token for that
account, which must not reach a recording any more than Rock's key does.

Whether this holds can only be settled with an account. What to try is the
last part of the next list.

### Changes needed to the shared types

In `lib/integrations/records/types.ts` and
`supabase/functions/_shared/records-types.ts`. Nothing here is changed yet.

`RecordsCredentials` (`baseUrl` and `key`):

- **Becomes one shape per provider.** Planning Center has no address to
  store and no key: it has an access token, a refresh token and the time the
  access token ends. `baseUrl` is documented as an origin accepted by
  `parseRecordsAddress()`, which has nothing to accept here.
- **Has to be writable.** The access token lasts 2 hours and each refresh
  replaces the refresh token, so the stored secret changes during ordinary
  use. Today every call takes credentials by value and only reads.
  Recommended: shared code, not the provider, renews the tokens before a
  call and saves them, under a lock per connection, in both the app and the
  nightly function; providers go on taking credentials by value.
- **Identity moves off the address.** `records_save_connection()` keeps a
  church's links when the provider and address are unchanged. Here it would
  compare the church's Planning Center id, read when connecting.

`RecordsConnectStep` (`addressLabel`, `addressPlaceholder`, `keyLabel`,
`keyHelp`):

- **Gains a second kind:** send the church admin to the provider and take
  them back, with wording for the button and for which Planning Center user
  should approve. There is no address or key to type, and the terms forbid
  asking for one.

`RecordsProvider`:

- **`RecordsProviderId`** gains `"planning_center"`. The check on
  `records_connections.provider` widens with it, in the connect ticket's
  migration.
- **Approval steps**, for a provider that connects this way: the address to
  send the church admin to, exchanging the code for tokens, renewing them,
  and revoking them on disconnect. Disconnect makes no call to a provider
  today.
- **`checkConnection()`** is documented as proving "the address is this
  provider and the key can read people". Here it proves the tokens work and
  can read people, and it has to return which church they belong to.
- **`personUrl(baseUrl, id)`** takes an address the connection doesn't have.
  It should take the connection, or the provider should build the address
  from the id alone.
- **`findByLastNames()` and `findByIds()`** fit as they are;
  `incompleteLastNames` already covers a name whose pages couldn't all be
  read.

Found on the way, outside the three the ticket names:

- **`RecordsFailure`** has no kind for a 429 and `RecordsError` carries no
  wait. A refresh that is told to wait should pause and go on, not report
  the records as unreachable.
- **`RecordsIntake` and `RecordsIntakeSetup`** assume a write key
  (`keyLabel`, `keyHelp`, "a write key separate from the read key") and that
  sending "never changes a record". See
  [Sending new people](#8-sending-new-people).
- **`RecordsHouseholdSource.familyOf()`** returns one family per person. It
  can stay if the provider applies the rule in
  [Households and children](#6-households-and-children).
- **`RecordsCopySource.photo(creds, token, maxEdge)`** assumes the provider
  resizes. Here the token is an address on another host and two42 resizes.
- **`RecordsChanges`, `RecordsCopyPerson`, `RecordsPhone`, `RecordsDate` and
  `RecordsPresence`** fit as they are.
- **Requests** need a `User-Agent` and `X-PCO-API-Version` on every call,
  and `safeFetch` has to allow the two fixed hosts in place of a church's
  own address.

### Still open for Planning Center

Each needs a Planning Center account. In the order to try them:

1. **Sign up** two42's own organization on the free tier, add the sample
   data, and create the OAuth application, with separate ones for staging
   and development. Note anything the sign-up asks that the documentation
   doesn't mention.
2. **Approve as a Viewer** and read a person with the fields in
   [Copying details](#4-copying-details). Note which come back empty for a
   Viewer and filled for an Editor. Find the setting that lets a Viewer
   edit people, try a `PATCH` on a person with it on and with it off, and
   decide whether the connect step should ask for it to be off.
3. **Mark a person deceased** in Planning Center and read them: `status`,
   `inactivated_at`, `inactive_reason`. Confirm a deceased person is always
   inactive.
4. **Ask for several ids at once:** `where[id]=1,2,3` and
   `where[id][]=1&where[id][]=2`. This settles `findByIds` and live details.
5. **Change a phone, an address, a title and a household membership** and
   read the person's `updated_at` after each. Delete a phone and read it
   again. Try `where[updated_at][gte]` and `order=updated_at,id`, on
   people and on phone numbers, and whether a filter on `id` can carry on
   within one time. The OpenAPI document also lists
   `where[phone_numbers][updated_at][gt]` and
   `where[households][updated_at][gt]` on the people list; check whether
   they return people whose phones or households changed, which would fold
   the phone list into one request.
6. **Enter a birthday and an anniversary with no year** in Planning Center
   and read what the API returns.
7. **Read `gender`, `marital_status` and phone and address `location`** on
   the sample data, for the values a church actually has.
8. **Fetch a real photo and an initials picture** from the photo host: with
   and without the token, and whether a size can be asked for.
9. **Refresh a token twice with the same refresh token**, to learn whether
   the old one stops working at once. This decides how strict the lock
   around renewing has to be. Then revoke the application from the
   church's side and note what a request and a refresh each return: that
   reply is how the provider tells a revocation from an outage.
10. **Approve the same application as a second user** of the same church
    and check the first user's tokens still work, for sending new people.
11. **Submit a form** for a new person and for an existing one, with and
    without a phone answer, and note every email Planning Center sends.
12. **List `GET /webhooks/v2/available_events`** for the People events,
    and check whether a deleted and a merged person each raise one.
13. **Run past the limit** on purpose once, and record the 429.
14. **Seed and clean up:** create each thing in
    [Testing](#10-testing) through the API, delete it again, and note what
    can't be deleted or needs an Organization Administrator. Confirm a form
    made by hand survives.
15. **Record** the replies to each request above in place of the documented
    examples in this section. Replace every access token, refresh token and
    client secret with a fixed placeholder before a reply is saved: the
    replies to step 9 hold tokens that work.

### Planning Center sources

`https://developer.planning.center/docs/`, the address on the ticket, could
not be reached from the machine this was written on. The same documentation
is served at `https://api.planningcenteronline.com/docs`, which the Developer
Terms name as the documentation, and that is what is linked here.

- Documentation: <https://api.planningcenteronline.com/docs>, with
  [Getting started](https://api.planningcenteronline.com/docs/overview/getting-started),
  [Authentication](https://api.planningcenteronline.com/docs/overview/authentication),
  [JSON-API](https://api.planningcenteronline.com/docs/overview/json-api),
  [Dates & times](https://api.planningcenteronline.com/docs/overview/dates-times),
  [Rate limiting](https://api.planningcenteronline.com/docs/overview/rate-limiting),
  [Webhooks](https://api.planningcenteronline.com/docs/overview/webhooks),
  [Versioning](https://api.planningcenteronline.com/docs/overview/versioning)
  and [Errors](https://api.planningcenteronline.com/docs/overview/errors).
- People API reference, version `2026-10-05`:
  <https://api.planningcenteronline.com/people/v2/documentation/2026-10-05>,
  one page per resource under `/vertices/<name>`, and the same as OpenAPI at
  <https://api.planningcenteronline.com/people/v2/open_api/2026-10-05>
  (filters, paging, the `people` scope and the OAuth addresses).
- Webhooks API reference:
  <https://api.planningcenteronline.com/webhooks/v2/documentation>.
- Developer Terms, last updated 2026-12-03:
  <https://www.planningcenter.com/developer-terms>.
- Terms of Service, last updated 2026-12-03:
  <https://www.planningcenter.com/terms>.
- Permissions in People:
  <https://help.planningcenter.com/en/136861-permissions-in-people.html>.
- Planning Center's developer repository:
  <https://github.com/planningcenter/developers>.
