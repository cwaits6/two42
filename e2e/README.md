# Browser guard rails

Playwright specs, Chromium only, that prove what a signed-in member actually
sees at the tenancy and visibility boundaries. pgTAP proves the rules at the
SQL layer (`supabase/tests/`); these specs assert the rendered consequence of
the same rules and nothing else.

## Running

```bash
npm run test:e2e
```

The config builds the app (`next build`, then `next start` with `NODE_ENV=test`)
on port 3142 and runs against whatever Supabase the build's env points at —
locally, the shared stack on `:54321`, whose seed is already applied. Nothing
is reset. Before the app it starts the fake church records server on `:54390`
and the church records refresh function on `:54392`, the latter under Deno,
which must be installed. Set `E2E_PORT` if 3142 is taken, `E2E_RECORDS_PORT` or
`E2E_REFRESH_PORT` for the other two, or `E2E_BASE_URL` to use a server that is
already up; the church records specs then need all three started the way
`playwright.config.ts` starts them. `npx playwright show-report` opens the last HTML report.

The refresh function refreshes every connected church in the stack, so the two
specs that call it fail before calling it when a church other than the fixture
church has a records connection.

In CI the `e2e` job in `.github/workflows/test.yml` stands up an ephemeral
stack with `npx supabase start` (the pinned CLI, never the remote project),
hands the build that stack's own service key (the token pages read their
anchor row on the service client), and is the only sanctioned way to run the
suite there. It runs when a change
touches `app/`, `components/`, `lib/`, `supabase/migrations/`,
`supabase/seed.sql`, `e2e/`, `playwright.config.ts`, `package.json`,
`package-lock.json`, `next.config.ts`, `proxy.ts`, `instrumentation.ts`,
`supabase/config.toml`, `scripts/start-supabase-stack.sh`, `supabase/functions/_shared/`,
`supabase/functions/refresh-church-records/`, `deno.lock`, or the workflow file
itself. The job reserves the stack's ports as its first step, and that script
retries the start once if it fails on a port bind. The browser cache also carries
the .deb files of Chromium's system packages, so a cache hit installs them from
disk and reaches the apt mirror only if they fall short.

On a shared local stack the specs assume the seed defaults for
`directory_visibility`, `group_creation_policy` (`approval`),
`group_discovery` (on) and `invite_link_policy` (`join`), and that no group is
private; the five specs that change those settings normalise them back in
`beforeAll` and `afterAll`.
`admin-join-queue.spec.ts` is the one spec that inserts rows — a join request
and the membership its approval creates — and it deletes both in `beforeAll`
and `afterAll` through the stack's Postgres container
(`supabase_db_small-group-hub`, the name `supabase start` derives from
`config.toml`), because no UI deletes a reviewed request. `pending-group-access.spec.ts`
moves Isaac to pending and back through the same container, and sets him
back to member in `beforeAll` and `afterAll`. `team-lead-roster.spec.ts`
builds a Group B team (Leo as its lead, Henry as a member) through the same
container in `beforeAll` and deletes it in `afterAll`, because the seed has
no team lead. `serving-team-note.spec.ts` builds a Group B team (Leo as its lead, Henry as a member) and one send of its open dates from Leo with a note through the same container in `beforeAll`, turns the team's sign-ups off for its last test, and deletes the team, and the send with it, in `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `prayer-anonymity.spec.ts` posts one request through the page, its author
deletes it through the page in the last test, and the same container removes it
in `beforeAll` and `afterAll` if a test stops first; the request is stored sealed,
so the spec finds it by opening Group B's requests with `PRAYER_BODY_KEY` and
`PRAYER_AUTHOR_KEY`, read from the environment or `.env.local`
(`fixtures/prayerKeys.ts`), the same keys the app under test uses. `prayer-comments.spec.ts` posts an anonymous request
and comments on it through the page, and the same container deletes that
request, and its comments with it, in `beforeAll` and `afterAll`, finding it
the same way. `announcement-responses.spec.ts` reacts to and comments on the seeded Group B
announcement through the page, and the same container clears that announcement's
reactions and comments in `beforeAll` and `afterAll`; set `E2E_DB_CONTAINER` to
run it against another stack's container. `blocked-content.spec.ts` adds a Group B request by Leo, one by Zoe with Leo's comment on it, Leo's comment on the seeded Group B announcement and Isaac's block of Leo through the same container, takes the block away for its last test, and deletes all of them in `beforeAll` and `afterAll`. `account-deletion.spec.ts`
never deletes a seeded person: it creates its own people through the same
container, deletes them through the pages, and removes any left in `afterAll`. `profile-setup.spec.ts`
creates a Group B member who hasn't finished setup through the same container, because every seeded
person has, and removes them and the household they add in `beforeAll` and `afterAll`. `serving-cancel.spec.ts` builds a Group B team (Leo as its
lead, Henry, Chloe and Isaac as members) through the same container in
`beforeAll`, puts Henry and Chloe's date back before each test, and deletes the
team in `afterAll`. `serving-assign.spec.ts` builds a Group B team (Leo as its
lead, Henry and Chloe as members) and Nora Nolan, a member without an account
on that team, through the same container in `beforeAll`, clears the team's
dates and takes Isaac off the team before each test, adds 26 more members
without an account for its last block and deletes them after it, and deletes
the team and Nora in `afterAll`. `member-account.spec.ts` adds Nia Newell, a member without an account, to Group B through the same container in `beforeAll` and deletes her in `afterAll`, and adds her to Group C for one test and removes her again; it sends no email. `member-household.spec.ts` adds two members without an account to Group B through the same container in `beforeAll`: Elijah Mockingham, whom the Mockingham household also lists, and Nia Newell, in a household that lists her too, with a request to link her to the church admin's account; it puts Elijah in households through the page, links Nia, and in `afterAll` deletes both, that household and both listings, takes the church admin out of the household and puts Chloe's relationship back. `E2E_DB_CONTAINER` runs it and `households-hidden-people.spec.ts` against another stack's container. `event-replies.spec.ts` adds two past Group B events with Zoe's reply through the same
container in `beforeAll`, adds an upcoming one, Harvest picnic, for its head count tests alone, writes Isaac's, Zoe's, Henry's and Chloe's Sunday Class replies, for one date and for every date, through the pages, adds Nell Mockingham, a member without an account in Henry and Chloe's household, outside Group B until its last test, and removes
those replies, events and Nell in `beforeAll` and `afterAll`. `event-cohosts.spec.ts` adds a weekly event made by Leo
and a one-off with no host to Group B through the same container in `beforeAll`, adds and removes Isaac as the weekly event's
co-host through the page, then adds Nora Newell, a member without an account who co-hosts the weekly event, with a request to link her to Isaac's account, links her through the page, turns Leo's Show me as a host off and on through the page, adds two Trail walk events as Zoe through the page, and deletes those events and Nora in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-attendee-download.spec.ts` adds a weekly event made by Leo to Group B, co-hosted by Isaac, with answers, a note, one household's head counts and a sign-up, hides Hannah from the directory and gives the Dummyfields a household name that matches the Loremsworths' through the same container in `beforeAll`, cancels the event for one test, sets Isaac pending for another and removes him as co-host in the last, and deletes the event and puts Hannah, Isaac and the name back in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-change-notes.spec.ts` adds a one-time event made by Leo to Group B, with Isaac and Chloe Going and Henry on Can't go, through the same container in `beforeAll`, turns off both of Chloe's switches for changes, sets Isaac pending for one test, and deletes the event and puts Chloe's switches and Isaac back in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-answer-notices.spec.ts` adds a weekly event made by Leo with Isaac as its co-host to Group B through the same container in `beforeAll`, saves both hosts' choices through the page, and deletes the event in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-getting-there.spec.ts` adds twelve Group B events made by Leo, on the day, the day after and two days before, with Isaac or the church admin as co-host and contact, answers from Henry, Chloe and Zoe, and one Group C event made by Amelia, through the same container in `beforeAll`, saves the fields, the contact and Ask for RSVPs through the pages, takes Isaac out of the directory for one test and lists him again, and deletes the events in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-host-messages.spec.ts` adds a weekly event with Isaac as its co-host and one Maybe answer to Group B through the same container in `beforeAll`, sends one message through the page, to a seeded address on a reserved domain that no email leaves for, and deletes the event in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `event-items.spec.ts` adds a weekly event made by Leo to Group B through the same container in `beforeAll`, builds its list and signs people up through the page, turns the event's "Let the group see who's coming" off and sets Isaac pending through the container, and deletes the event and sets Isaac back in `beforeAll` and `afterAll`; one assignment leaves a notice that no job sends in the suite; `E2E_DB_CONTAINER` runs it against another stack's container. `event-chat.spec.ts` turns the church's Messages switch on and adds a one-time Group B event with two answers through the same container in `beforeAll`, stores one unreadable message in its chat, and in `afterAll` deletes the event and the report and puts the switch back; `E2E_DB_CONTAINER` runs it against another stack's container. `event-questions.spec.ts` adds two Group B events and a past Supper club rotation with a food note through the same container in `beforeAll`, answers them through the pages, and deletes all three in `beforeAll` and `afterAll`. `event-attendee-list.spec.ts` adds
a weekly Group B event made by Leo, with co-hosts, answers and one household's head counts, and hides Hannah and Ruth from the directory through the same
container in `beforeAll`, turns the event's setting off through the page, and deletes the event and lists both again in `beforeAll` and `afterAll`. `serving-dates-couples.spec.ts` builds a Group B team on a
set block of 30 Sundays (Leo as its lead, Isaac as a member) through the same
container in `beforeAll`, adds Henry and Chloe through the page, shortens the
block in its last test, and deletes the team in `afterAll`. `directory-no-hide-settings.spec.ts` changes the Mockingham
household and Chloe's profile through the page and the same container, and puts
their seeded values back in `afterAll`. `children-directory.spec.ts` adds a child
to the Mockingham household through the page, inserts an invited adult and an
approved access request through the same container, and deletes those rows there
in `beforeAll` and `afterAll`. `anniversaries-unlisted-couple.spec.ts` opens the
directory to the whole church, adds a household record claimed by Chloe to the
Mockingham household, moves the household's anniversary to within two days of
today in the church's time zone and unlists Henry and Chloe through the same
container, because the seed has no claimed spouse record; it deletes the record
and puts the seeded listing, anniversary and `directory_visibility` back in
`beforeAll` and `afterAll`. `households-hidden-people.spec.ts` opens the directory to the whole church, adds a household record claimed by Chloe to the Mockingham household, an Accountless household listing one child and Nola Newell, a member of Group B without an account, whom two tests put in each household, and hides Henry, Chloe and Ethan from the directory through the same container; it deletes the record, the household and Nola and puts the seeded listing and `directory_visibility` back in `beforeAll` and `afterAll`. `hidden-people-in-groups.spec.ts` hides Chloe from the directory and, for one test, opens the directory to the whole church through the same container, has Isaac report and block her through the page, and in `beforeAll` and `afterAll` lists her again, puts `directory_visibility` back and deletes his report and block. For Zoe's tests it adds two Group B teams, one led by Chloe with a past serving date, an invite link Chloe made, a permission for her and her place in Leadership, and deletes them; `E2E_DB_CONTAINER` runs it against another stack's container. `member-since.spec.ts` writes Ruth's and Caleb's Member since in Group B and hides Caleb from the directory through the same container in `beforeAll`, and deletes both dates and lists him again in `beforeAll` and `afterAll`; `E2E_DB_CONTAINER` runs it against another stack's container. `hidden-email.spec.ts` turns Chloe's email setting
on, and gives her a mobile number the profile form accepts, through the same
container in `beforeAll`; `afterAll` puts the seed default (off) and the seed's
number back and clears the occupation its last test saves for her. `group-settings.spec.ts` makes Zoe a leader of Group C and
inserts Amelia's request to join Group B and Isaac's to join Group C through
the same container in `beforeAll`, and deletes those rows, Zoe's Group C leadership and the Group C membership
its approval gives Isaac in `beforeAll` and `afterAll`. `household-names-agree.spec.ts` moves the
Mockingham household's anniversary to today in the church's time zone through the
same container, and puts the seeded date back in `beforeAll` and `afterAll`.
`usage-counts.spec.ts` adds three usage counts dated 89 days back through the
same container in `beforeAll` and deletes exactly those in `afterAll`; the
pages it opens add to the church's counts for the day, as every visit does.
`household-invite-existing-account.spec.ts` creates its own two people, one in
another church, their records in the Seedly household and an invite for each
through the same container, and deletes them in `beforeAll` and `afterAll`.
`supper-club.spec.ts` turns Group B's Supper club on with a text about hosting and builds a published
rotation (Henry and Chloe hosting Isaac at one table, Leo hosting Zoe at another,
Isaac's party bringing Dessert and Zoe's Bread, the church admin at none)
through the same container in `beforeAll`; one test puts the church admin on
the waiting list and deletes that party when it ends. `afterAll` deletes the
rotation, which takes every row under it, turns the switch back off, clears the text and removes
Isaac's calendar link; `E2E_DB_CONTAINER` runs it against another stack's container.
`group-permissions.spec.ts` gives Isaac the members permission and Henry calendar and
announcements, and makes a Group B team with Leo on it (`Care team`) the group's
prayer team, through the same container in `beforeAll`; Chloe posts one request
to the prayer team through the page. `afterAll` deletes Group B's prayer-team
requests, turns the prayer team off, deletes the team and removes the two
people's permissions.
`message-reports.spec.ts` turns Messages on for the church and builds a direct
message between Isaac and Leo with two rows of ciphertext from Leo through the
same container in `beforeAll`; Isaac reports one through `/api/messages/reports`,
with the earlier message and a photo.
`afterAll` deletes the direct message, which takes the report, its earlier
message and the removal with it, removes the report's photo through the stack's
Storage container (`E2E_STORAGE_CONTAINER`, beside `E2E_DB_CONTAINER`), and puts the
Messages switch back as it was, even when the photo's removal fails.
`messages-web.spec.ts` turns the church's Messages switch on (the seed default
is off), sets Group B's chat to one unread sequence number and builds a Group B
team (Leo as its lead, Henry as a member) through the same container in
`beforeAll`; Zoe and Leo turn the group's and the team's chat off and on
through the pages. `afterAll` turns Messages back off, puts the sequence
number back to 0, turns Group B's, Group C's and the team's chat on and deletes
the team. It writes no message, device or key. Set `E2E_DB_CONTAINER` to run it
against another stack's container.
The four `church-records-*.spec.ts` specs write no connection, link, setting or
copied value themselves. Each builds a church of its own through the same
container in `beforeAll` (`fixtures/recordsChurch.ts`: Fixture Records Church,
seven people named for the Rock fixtures, their households and one group) and
deletes it in `afterAll`; no seeded person or church is touched. Everything
else happens through the app, which reads the fake church records server
described under "The fake church records server" below. They need
`RECORDS_KEY_SECRET` for the app under test (from the environment or
`.env.local`), which the CI job generates. `church-records-intake.spec.ts` also
creates a newcomer who hasn't finished setup (Ottoline Pennywhistle) and
removes them with the church.

## The fake church records server

`records-providers/server.mjs` answers the app's requests to a church's records
with what a real, seeded Rock answered to the same request. The recordings are
in `records-providers/rock/recordings/`, made by the Rock runner workflow
([`records-providers/rock/README.md`](records-providers/rock/README.md)); the
fake holds no logic about Rock. The provider is the first label of the host
name (`rock.records-fake.test`), so another provider is another folder of
recordings.

- **Matching.** A request matches a recording by method, path and query. The
  query's keys may come in any order, and so may the operands of an OData
  `and` or `or`; everything else is compared exactly. A reply recorded for the
  read key is not given to the write key, and a key the fake doesn't know gets
  what Rock answered a wrong key.
- **An unrecorded request fails the test.** The fake answers it 501, logs
  `records-fake UNMATCHED rock GET /api/…`, and every test in the four specs
  fails afterwards with the method and path. If the request is right, record
  again; if not, the app changed what it asks Rock for.
- **The log.** Each request the fake answers is one line of the run's output,
  `records-fake rock GET /api/People?… -> people/connect-1 (200)`, naming the
  recording that answered. No key is logged.
- **How the app reaches it.** Church records requests only go to public
  addresses. The guard makes one exception, for a process whose `NODE_ENV` is
  `test`, that has none of the hosting platforms' variables set, and only for
  the one `.test` host named in `RECORDS_TEST_PROVIDER_HOST`, which it then
  connects to on this machine. `playwright.config.ts` sets both for the app
  and the refresh function it starts. The request still goes over TLS, to a
  certificate made for the run (`e2e/.auth/records-fake/`). Never set
  `RECORDS_TEST_PROVIDER_HOST` on a deployment; it would be ignored there, and
  `lib/integrations/records/safeFetch.test.ts` proves that.
- **Checks without a browser.** `node --test "e2e/records-providers/**/*.check.mjs"`
  runs the fake's matching rules and replays the whole scenario
  (`records-providers/rock/scenario.mjs`) against the recordings with two42's
  own Rock code. The `e2e` job runs it first.
- **The nightly drift check.** The fake is only as true as its recordings, so
  the Rock runner workflow builds a Rock every night, records again and
  compares the shape of each reply with the committed recording: the requests
  made, the status, and every field's name and type, never a value, except
  under a field recorded only as null, which has nothing to compare. A
  difference fails that run and lists each recording and field; the issue
  "Rock's replies drifted from the recordings" holds the latest list until
  the shapes agree again. To record again, run
  `e2e/records-providers/rock/record.sh` from a branch that is on GitHub,
  review the diff and commit it. It never runs on a pull request:
  [`records-providers/rock/README.md`](records-providers/rock/README.md),
  "Drift check".

## Personas

Every persona comes from `supabase/seed.sql` and signs in with
`password123`. The fixture in `fixtures/auth.ts` signs in through the real
`/login` form once per persona and caches the browser storage state under
`e2e/.auth/` (gitignored, reused for 30 minutes). Delete that directory if a
persona looks signed out.

| Key         | Account                           | Groups            |
| ----------- | --------------------------------- | ----------------- |
| `admin`     | admin@local.dev                   | leads A, member B |
| `oneGroup`  | isaac.seedly@example.test         | B                 |
| `twoGroups` | leo.loremsworth@example.test      | B, C              |
| `leadsC`    | amelia.demoski@example.test       | leads C           |
| `leadsB`    | zoe.dummyfield@example.test       | leads B           |
| `householdPrimary` | henry.mockingham@example.test | A, B          |
| `spouse`    | chloe.mockingham@example.test     | A, B              |
| `operator`  | platform@local.dev                | none; no church and no profile |

Group B and Group C are addressed by the fixed ids the seed inserts
(`fixtures/personas.ts`). Group A is the migration-created group and has no
fixed id, so no spec addresses it by URL. The seed has no `pending` account
linked by a family-invite claim, so that half of the household boundary is
not covered here.

## Specs

| Spec                                 | Boundary                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `directory-scope.spec.ts`            | Scope control absent for a one-group member; options, roster, tab carry-over, search       |
| `directory-edit-mode.spec.ts`        | A member of the group who isn't a leader sees no Edit members control and no Edit or Remove on any row; the group's leader sees no row Edit or Remove until Edit members is pressed, then Edit and Remove on each row with Remove off on their own, and none again once it is pressed off |
| `directory-visibility-toggle.spec.ts`| The org-wide switch adds and removes "Everyone in …"; outsiders marked; left off in afterAll   |
| `household-boundary.spec.ts`         | Only households sharing a group are listed; a deep link to another's opens nothing         |
| `group-frame.spec.ts`                | Switcher lists own groups only; a foreign `/g/<id>/…` is a 404, while Admin › Groups opens that group's page for the church admin with its leader and members; content stays in its group |
| `anonymous.spec.ts`                  | `/directory` and `/g/<id>/directory` redirect to `/login`                                  |
| `group-creation-policy.spec.ts`      | The org's create policy decides whether a member sees "Request a group", "Add a group" or neither; restored to approval in afterAll |
| `group-discovery.spec.ts`            | A private group is listed for its members and tagged for the org admin but absent for everyone else, and its deep link stays a 404; the org switch removes Find a group and every other group; both restored in afterAll |
| `admin-join-queue.spec.ts`           | A join request for a group the org admin does not lead is counted on Admin › Requests and listed there under its group; Decline (confirmed in the dialog) removes it, lowers the count and leaves the requester out; a second request approved gains the requester the group in their switcher and lowers the count; the request and membership rows are deleted in afterAll |
| `group-invite.spec.ts`               | A leader's invite link names the group and offers the signup form to a stranger until it is revoked, after which the same URL shows the one dead-link message and no form; a non-member gets a 404 on the invites page; the created link is revoked in afterAll |
| `invite-approval.spec.ts`            | A link added with Ask before letting people in shows Asks before letting people in; someone without an account sees Ask to join and Send request, then "Request sent" and that the leaders will email them, not to check their email; the group's Requests lists them with New to two42 and "· from an invite link"; the church admin's Access requests does not; they are not in the group's directory; the link and the request are deleted in afterAll |
| `invite-ask-admin.spec.ts`           | With the church's Invite links setting on Ask a church admin first, someone without an account who sends an invite link's form is told "Request sent" and not to check their email; the church admin sees them under Access requests with the group the link is for and Approve; they are not on Members nor in the group's directory; the setting is put back to Join right away, the link revoked and the request deleted in afterAll |
| `role-changes.spec.ts`               | A church admin sees a known line on Role changes ("Isaac Seedly became a leader of Group B." and who made them one); a group leader and a member opening its address are sent away and never see it; the line is added and deleted through the stack's Postgres container |
| `pending-group-access.spec.ts`       | A member moved back to pending gets a 404 on their group's pages and the pending card at Home; while pending the account menu offers only Help, Privacy, Terms and Sign out; approved again, the same group's announcements show with no re-adding and My profile and Settings are back; set back to member in afterAll |
| `signed-in-frame.spec.ts`            | At 390 and at 1280 a one-group member, a two-group member, a leader, the church admin and the operator each get an account menu with exactly their rows, and the members their exact page list, with Group settings for the leader alone, and inside Group settings the leader gets its seven sections, Permissions last, under the way back to the group: Church admin is offered only to the church admin and Platform only to the operator, and a member is offered neither; at 390 the bar holds the wordmark and one Menu button and the group switcher is inside the menu, at 1280 there is no Menu button; a member of two groups has one Home inside a group and reaches all groups from the switcher's first row and the wordmark; nobody signed in has a footer; signed in, everyone but the operator lands on Home from `/login` and `/forgot-password`; signing out from the account menu ends the session on that device and says so when the server could not be told |
| `fund-pickers.spec.ts`               | A leader of two groups, a church admin and a member are offered only the current group's members in a fund's pickers, and nobody from another church; a member hidden from the directory is offered; a fund in "Needs review" or "Needs a recipient" is off Give for a member, and a leader sees its status and can reach it; the rows created are removed in afterAll |
| `retired-fund.spec.ts`               | A member sees a retired fund that goes to them under Hidden from members with Edit, and not one that goes to another member, who sees only their own; a member who receives neither sees neither; the member reopens theirs with Reopen fund and every member sees it on Give again; retiring it puts it back under Hidden from members; the funds created are removed in afterAll |
| `about-leadership-picker.spec.ts`    | Edit About's leadership picker lists the group's members and no one from another group, and its save answers 409 for someone outside the group; nothing is written |
| `team-lead-roster.spec.ts`           | A team lead who does not lead the group has Serving among the group's pages and sees the team's members with Remove on non-leads only; Add person lists the group's members not on the team and no one from another group; an add and a remove go through; a group member not on the team sees the team's members as a list to read, with no roster controls; with serving signups off the Serving page links the team for its lead, who still gets the roster, while that member sees no link and is sent back to the Serving page; the team is deleted in afterAll |
| `serving-team-note.spec.ts`          | At 390 and at 1280, a member of a team and its team lead read the note sent with the team's open dates, under the sender's name; a group member who is not on the team opens the team's page and is shown no note; with sign-ups off the team lead is shown none; the team is deleted in afterAll |
| `prayer-anonymity.spec.ts`          | A member, the group's leader and a church admin in the group see an anonymous request as "Anonymous", with the same text, no author name, no "You", no "Mark answered" and no "Edit", and not under My requests, and only the leader, who holds Moderate prayer, sees Delete on it; its author sees it as theirs, under My requests, and can mark it answered, while it is stored with no author, no plaintext and only a hash; Home offers it to a member and not to its author; a request shared by name still shows the name; the author sees Delete on their own request, by name or anonymous, and deleting takes a confirmation; the request is deleted in afterAll |
| `prayer-comments.spec.ts`           | A comment for the group shows to every member, with its writer's name; a comment for only the person who asked shows to its writer and to the anonymous asker, and not to a leader or a church admin; a comment with the name hidden shows Anonymous to the leader and the asker, and You to its writer; a leader deletes a member's comment |
| `announcement-responses.spec.ts`    | At 390 and at 1280, Group B's members react to a Group B announcement with one from the row and one from the full list, see the count and who reacted, and comment; a member edits only their own comment; a member of another group, whose own group's page opens, gets a 404 on this one and sees no reactions, no comments and no announcement; the group's leader deletes a member's comment and has no Edit on it; taking a reaction back drops the count |
| `blocked-content.spec.ts`           | A member who blocked someone sees none of that person's prayer requests, prayer comments or announcement comments, while another member of the group sees all three; once unblocked, the request and comment show again |
| `account-deletion.spec.ts`          | A person the spec created deletes their account from Settings, the confirmation naming the fund left with no recipient and what the download leaves out, and can't sign in afterwards; their download holds their own anonymous requests, the one stored only as a hash opened and included, and no other member; the deletion removes that hashed request, which no foreign key reaches; a fund with a second person goes to them, needing review, and the confirmation says so; a church admin's row menu offers Delete account on others and not on their own row, the route refuses their own id, deleting someone leaves no row for them on Members, and the last church admin is told so with no confirmation offered; a member is refused the admin route and a church admin gets a 404 for someone in another church, with both people still there; the people created are removed in afterAll |
| `serving-dates-couples.spec.ts`     | A team lead adding someone whose spouse is in the group is asked "Also add …?" and Add both puts both on the team; Team settings shows the block's "30 Sundays"; the schedule lists every Sunday of the block with "30 open dates through …", and a crafted request for a date outside the block is refused; a spouse is asked who is serving and about the next week in one dialog and books both weeks for both, with no question on the block's last date; the other spouse sees "You & Henry" and can switch a date to just them; a member with no spouse sees the couple by name, has no Change, and is asked only about the next week; a team lead whose block ends within two weeks gets "Greeters needs more dates" on Home and a member does not; once the spouse is off the team, the member is not asked who is serving and signs up alone; the team is deleted in afterAll |
| `serving-cancel.spec.ts`            | A spouse listed on a date, who did not tap Sign up, cancels it from the team schedule at 390 and 1280 and the date opens up; the person who tapped Sign up, the team lead and the group leader can each still cancel it; a team member not listed sees no Cancel or Remove button and the API refuses them with the date still taken; the team is deleted in afterAll |
| `serving-assign.spec.ts`            | A team's lead and the group's leader see Add someone on every open date, and its picker lists that team's members, one marked No account, and not a group member who is off the team; the lead puts the member without an account on a date and then has Change and Remove on it; a member on the team sees no Add someone, Change or Remove, and `POST /api/serving/assignments` answers 403 for them; the picker shows the rest of the group only after Choose from the group, under "Not on Welcome desk yet", and never someone outside the group; at 390 and 1280 the lead picks a spouse, is offered both or either one, saves both and the date names the couple, then changes it to one of them and to someone else; a crafted request for two people who are not a couple answers 400 and the date stays open; the group leader chooses a group member who is off the team, who is then on the team and the date and listed once; that member's name typed into Add someone new offers them instead; with 30 people on the team, at 390 and 1280 the last name is reached with the mouse wheel and chosen with Save and Add someone new in view and the page behind unmoved, search narrows the list, and in a 420-high window the dialog stays inside the window |
| `member-account.spec.ts`            | With Edit members on, the group's leader opening a member without an account sees Invite to two42 and Link to account, the invite asks for an Email, and the link picker lists nobody until a name is typed and then offers a person with an account; once the member is also in a group the leader doesn't lead, neither button shows, "Only a church admin can do this for someone in more than one group." does, and both routes answer 403; a member with an account has neither button; a member of the group who is not a leader sees the member without an account and neither button, and `POST /api/groups/[groupId]/members/[profileId]/invite` and `…/link` answer 403 for them |
| `member-household.spec.ts`          | At 390 and 1280 a church admin puts a member without an account in a household only with a relationship, sees both saved, and takes them out; asked if they are someone the household lists, Cancel saves nothing and Same person shows them once on Households, in Birthdays, in the household's directory entry and on My profile, and is not asked again; the household's primary edits them and changes their relationship but has no Remove, and someone else in the household has neither; an account with no household is told which household it joins before linking and is in it after, with nobody listed on Households a second time |
| `directory-no-hide-settings.spec.ts` | No hide setting but email and the listing on the profile, household and admin forms at 390 and 1280; a yearless anniversary shows month and day with no "Married"; a stored anniversary shows on the full Anniversaries list, This week and the card; the email setting removes the email, and the listing setting leaves the person's name on Members with none of their details and takes them off their household's card; the household phone shows a spouse's number under their name, follows them clearing it, and either spouse can clear the choice; the seed is restored in afterAll |
| `member-since.spec.ts`              | At 390 and 1280 a member of a group sees "Member since Sep 2015" on a person's entry, with no day, no Joined two42 and no "Set by", and the answer the browser gets holds no origin, no name of who set it and no account month; someone who hides their details shows neither date, to a member and to the leader, and is not in that answer; a member of two groups sees no date under All my groups, where no dates are read, and sees it under This group; the group's leader also sees Joined two42 and, in Edit member, the saved day and "Set by Zoe Dummyfield" |
| `children-directory.spec.ts`         | A child's Year field is gone from the add form, which says entered details are shown and that a child can't be invited; a child with only a name shows only that name to a member in the same group, with no "Child" label and no birthday; a seeded child's birthday shows without a year; the household's primary and the church admin still list and manage the children; the household invite and account setup forms state the 13 or older requirement; the added rows are deleted in afterAll |
| `anniversaries-unlisted-couple.spec.ts` | Under "Everyone in …", a couple who are both listed has one Anniversaries row on every filter; a listed primary whose claimed spouse is unlisted keeps a row that names only the primary, and a couple who are both unlisted has none and no household name on the page; a listed primary whose spouse has no account keeps their row; the claimed record is deleted and the seed restored in afterAll |
| `hidden-people-in-groups.spec.ts`    | At 390 and at 1280, a member, a church admin and her spouse, who share Group B with someone hidden from the directory, find her by name on Members, and her page holds her name and ⋯ with no contact detail, birthday or household; the answers the member's browser gets hold no email or phone of hers, and only the group the two share; Female, Birthdays and her household leave her out; someone who shares no group finds no trace of her with the directory open to everyone, by link either, and can't report her; a member reports and blocks her from her page and the report reaches the church admin; a leader who is not a church admin sees her by name on Serving, the team's page, Teams, Who has served, Permissions, Invite links, the prayer team confirmation and Leadership, and is offered her for a serving date, a team and Leadership; restored in afterAll |
| `households-hidden-people.spec.ts`   | Under "Everyone in …", a listed couple's Households row names both and either name finds it; a spouse hidden from the directory is not named on the row and searching their name finds no household; a household whose only person is hidden has no row; a household whose people with an account are all hidden has no row, its children find no household and their birthdays are not listed; a household with no one with an account keeps its row; a church admin still opens that hidden household in church admin; the added rows are deleted and the seed restored in afterAll; a member without an account in a household whose people with an account are all hidden does not keep its row, and their own entry shows without its address; a household whose only member has no account keeps its row |
| `hidden-email.spec.ts`               | A member in the same group sees a person who hides their email with no email on their card, and still sees a visible one; the household's primary is shown their spouse's setting and no Email field; the person sees their own email on My profile; a church admin sees it in Members and in the Email field of that person's edit page; the household's primary still saves their spouse's profile and hide setting; the setting, the mobile number and the occupation are put back in afterAll |
| `event-replies.spec.ts`              | At 390, a member answering Going on the first Sunday Class date in List leaves the second date with no reply chosen; List shows 10 dates and Show more dates adds 10, reaching later months; the leader answering the second date on its page is the only name under Who's coming there, and the member is the only one on the first date; a past one-time event and a past date of a repeating event show no reply buttons and still list who said they were going; choosing the current reply again clears it on that date, and the other date keeps its own; one member answering Going on the first date and Can't go on the second in List keeps both after a reload, and is listed under Who's coming on the first date only; at 390 and 1280 the household's primary answers once for themselves and their spouse and both are listed under Who's coming on that date only, answers for the spouse alone, sees the spouse's Can't go before any tap with no answer shown as chosen while theirs differ, and clears both answers with one tap; an answer the spouse changes shows on the primary's page; an answer in List is the primary's alone; a household member without an account is offered only once they are in the group, and is then listed and counted; on an upcoming event that asks for others and childcare, at 390 and 1280, Going saves nothing until Save, the answer folds and Change answer opens it with the saved counts, no more others than the limit and no more childcare than kids coming can be saved, the spouse sees and changes the household's one set, the group's leader sees the household as one entry with its counts and how many kids need childcare, and another member sees only the adult and kid totals, reads no household's counts and no childcare number through the API, sees both while they are the event's co-host, and adds their own after a quick Going in List; on an upcoming event with a spot limit, at 390 and 1280, a full date says Full and Going puts the household's primary and spouse on the waiting list with their number and off Who's coming, and both are going once spots open; two members answering Going at the same moment for the last spot leave exactly one waiting; a Going and one more other coming, saved at the same moment for the last spot, never both get it; others that don't fit are refused with "Only 1 spot is left." and save nothing; with names kept from the group a member sees the size of the waiting list and no names, on the page or through the API, while the leader sees who waits in order; after the reply-by date only Can't go is on; on a repeating event, at 390 and 1280, a member answers every date for themselves and their spouse, each date and Who's coming lists both, a change to one date leaves the others alone and clearing it goes back to the every-date answer, List answers for the member alone, and another member reads the household's Going for every date while the group can see who's coming and never their Can't go; the replies, the added events and that member are removed in afterAll |
| `event-cohosts.spec.ts`              | The leader adds a co-host from the search and the event's page names the maker and the co-host under Hosted by; an event with no host on record has no Hosted by; the co-host, with no permission, has Edit event on that event and not on another, saves the event and one date of it at a new time, reads the co-hosts without Add co-host, a remove x or Delete event, and sees the whole-event line in place of Co-hosts for This date only; the co-host cancels one date, sees it cancelled with no Edit event or Delete event, and restores it from Cancelled events; a member with the date's page open is refused an answer once it is cancelled, has no restore and no Cancelled events, and takes it off their own calendar until a restore brings it back; the member who made the event, with no permission, has Edit event and Delete event and removes the co-host, who then has no Edit event on the next page load; when a co-host without an account is linked to an account, the account is no host until it confirms, and after it takes the member's place under Hosted by on every date and saves the event, with no Delete event and no change to co-hosts; the member who made the event turns Show me as a host off and every date, one saved on its own included, names only the co-host, while they keep Edit event, Delete event, Add co-host and their own name under Going; the switch shows for Every date and gives way to the whole-event line for This date only and on a date saved on its own; at 390, the leader and the co-host have no switch and a save of theirs still leaves the maker out; turned on again the maker is named first, and off with no co-host left the event has no Hosted by; the leader's form for a new event has the switch on, an event added with it off has no Hosted by, and one added with it on names the leader |
| `event-change-notes.spec.ts`         | The leader is asked whether to tell people only when a save changes the time or the place, Keep editing saves nothing, and a save with a note is saved; a member who was told reads the whole note and who wrote it on the event's page, still sees it and is still Going once the event moves to another day, and no longer sees it while pending; a member who can't go, one whose switches for changes are off, the host who made the event, the leader who wrote the note and a church admin open the same page without it |
| `event-answer-notices.spec.ts`       | At 390, the member who made a weekly event, with no permission, is on Once a day under Tell me about answers, and Each answer picked on one date shows on every date; at 1280, its co-host has a choice of their own, picks Off without changing the other host's, gets the saved choice and the error line back when a save fails, and has no such setting on an event they don't host; a member at 390 and a church admin at 1280, neither a host, see Hosted by and no setting |
| `event-attendee-list.spec.ts`        | At 390 and 1280, a leader sees Going, Maybe, Can't go and No reply yet with the right names and counts on two dates of a repeating event, and so do the member who made it, a co-host with no permission and a co-host who is a church admin; a hidden member is named in the list for their answer or under No reply yet, on their own beside a listed household shown as one entry, with no link; a member who is not a host sees Going and Maybe only, hidden members named; with "Let the group see who's coming" turned off by the leader, that member sees the counts and no names, their spouse's Going included, still sees the household's answers and their own under Are you going?, and gets no Who's coming on a date nobody is coming to, while the leader sees all four lists; every host sees what a listed person and their hidden spouse bring on one line under the listed person alone, and how many kids need childcare, while the member sees only the adult and kid totals, with the setting on and off; the setting isn't on the form for one date, which shows the whole-event line once |
| `event-attendee-download.spec.ts`    | A leader, the member who made a repeating event and a co-host with no permission each download the names the page shows under each answer, with one household's numbers and sign-up on one row, a hidden member by name with no household, and first names after two households of the same name without hers; another date gives its own list; the printed list has names, households and numbers and no note or sign-up; a cancelled date still gives both; a member who is not a host and a church admin who is not one see neither button, and they, a person outside the group, someone signed out and a co-host who is pending are refused with no name; a co-host removed while the page is open is told they don't have permission and gets no file |
| `event-host-messages.spec.ts`        | At 390, a co-host with no permission sees Send a message, sends one to the only person who answered Maybe and reads it under Sent messages, with the choice and the number and no reader's name, on that date and not the next; at 1280 the group's leader reads the same list; at both widths, the member it was sent to opens it from its link and reads it under Messages from hosts with who sent it and no choice or number, while their spouse and a church admin, who were not sent it, see no button, no list and no message, and the API refuses their send; once that date is cancelled the co-host still sends and reads there and the member still reads, their spouse still sees nothing, and both messages are listed after a restore |
| `event-getting-there.spec.ts`      | At 390 and 1280, on the day of an event a member who answered Going reads Parking, Entrance and the contact's name under Getting there, with the contact's mobile number and Call and Text; so does a member who answered Maybe, a member with a spot on an event with a limit, and a member of the group on an event that asks for no RSVPs; a member who answered Can't go, one with no answer and one on the waiting list read the name only; on any other day, on a cancelled event, for a contact with no mobile number and for one not listed in the directory, the name only, with no number anywhere on the page; an event with none of the fields has no section; a church admin outside the event's group gets no page; at 1280 the section is a full-width row below the top area with its fields side by side, and at 390 it is directly above Are you going?; the leader fills in Parking and Entrance after Location and clears one, chooses the maker who does not show as a host and then No contact, turns Ask for RSVPs off with the contact kept, removes the co-host and the contact is gone, and changes Parking with This date only so every date shows it |
| `event-items.spec.ts`                | At 1280, a leader adds items to one date and to every date of a repeating event, changes one, assigns a member and deletes one from one date, and the other date shows only the every-date item. At 390, a member signs her household up, with the household chosen first, and the list shows the household's name and note. At both, a member who hosts nothing has none of the host's buttons, reads every name and note while the group is shown who's coming, signs up as just themself, changes the note and takes their name off. With that setting off, at both, the member sees how many each item has and their own job, and no other name, household or note, while the leader still reads them all; the other person of the household sees the household's sign-up, changes its note, is asked nothing when signing up as himself and is then offered no Sign up. At 390, a leader is refused a number needed below the sign-ups, removes a sign-up and deletes an item after the question. Two members sign up for the last one, and the second reads "That one just filled up." A member moved back to pending gets no page and no list. |
| `event-chat.spec.ts`                 | At 390 and 1280, with the church's Messages switch on, a co-host with no permission turns "Chat for this event" on; the leader, the member who made the event, that co-host, who can't go, and a member who answered Maybe see the Event chat card and its Open in the app opens Messages, while a member who has not answered, whose spouse has, and a church admin who has not see no card and read no conversation for the event through the API; changing Maybe to Can't go takes both away; with "Let the group see who's coming" off the setting can't be used and says why, the card goes, and both are back once it is on again; there is no setting without RSVPs, on a new event that repeats, on a repeating event or with Messages off, and then no card; a reported message stays on the church admin's Reports page after the event is deleted, with no Delete message, and can be dismissed |
| `event-questions.spec.ts`            | At 390 and 1280, the leader adds a required question with two choices to an event and asks about food needs; the household's primary choosing Going in List lands on the event's page with nothing saved, sees their own Supper club food note filled in, can't save until the question is answered, and saves for themselves alone; answering again they add their spouse and one other adult with a choice for each and one note; the spouse reads the food needs and choice saved for them and neither the primary's nor the note, and their own save leaves the primary's alone; the leader sees every note, choice and food need by name and the counts for each choice with the others in them; another member sees who's coming and none of it, on the page or through the API; someone who answers only for their spouse keeps no answer of their own, is not under Who's coming, and their note is read by them and the hosts alone until the household's last answer is cleared; the events and the rotation are removed in afterAll |
| `group-permissions.spec.ts`            | A member given only the members permission opens Group settings on Requests and sees exactly Requests, Invite links and Labels, and Details, Privacy and joining, Permissions and Teams send them to the group's Home; a member given calendar and announcements has Add announcement and Add event and no Group settings row; a request shared with the prayer team shows its poster's name, with the anonymous switch off and disabled, and is seen by its poster and a member of the team but not by the group's leader who isn't on the team, a church admin in the group or another member; the permissions, the team and its requests are removed in afterAll |
| `team-permissions.spec.ts`             | A plain member has no Group settings row; added to a team that carries Manage members they open Group settings and see Requests, Invite links and Labels, and the leader's Permissions page shows "Members (from … team)" on their row; taken off the team the row is gone and the address sends them to the group's Home; the team and its rows are removed in beforeAll and afterAll |
| `group-settings.spec.ts`             | A leader of two groups sees the number of requests to join waiting on their Group settings row and on Requests, for the group they are in only; inside Group settings the sections are one click apart; each group's Requests lists its own requester and not the other group's; declining on one and approving on the other removes each and its count; Group settings opens on Details and the old serving settings address on Teams; a member of the group who opens any Group settings address lands on the group's Home with no Group settings row and no request shown; the rows created are deleted in afterAll |
| `household-names-agree.spec.ts`      | Group Home's "This week" anniversaries name the same couples as the group Directory's This week, for a member, the household's primary and the church admin in Group B, who see the Mockinghams there, and for two Group C members, who don't; Group C's leader, who shares no group with that household, gets none of its people's names from a link to it |
| `usage-counts.spec.ts`               | A member who opens Usage lands on Home; opening an invite page and a group page adds to their patterns' counts and stores no token or id; a church admin sees the church's counts at 390 and 1280, a count under 5 as "fewer than 5", and the 7-day list leaves out an older count |
| `message-reports.spec.ts`            | A member's report of a message in a direct message reaches the church admin's Reports page as its reported copy, the earlier message and the photo sent with it and nothing else of the conversation, with who sent and reported it and no link to the conversation; the web has no page for a direct message, so a church admin who isn't in it gets a 404 at each address one would take; a member who opens Reports lands on Home; Dismiss takes the report off the list; Delete message moves the report to Removed |
| `household-invite-existing-account.spec.ts` | A person with an account who opens a household invite signs in and is returned to it, and is listed under Members with an account in the household only after pressing Join household, once, with their record gone from Others; a repeat join answers success; the same invite is refused, on the page and by the API, to someone signed in with another address as a different account, and to the invited address in another church as a dead link, and neither appears in the household; the people, records and invites created are deleted in afterAll |
| `profile-setup.spec.ts`             | A member who hasn't finished setup is sent from sign-in and from Home, the directory, a group page and My profile to profile setup; the Gender step offers Male and Female and they skip it; with no household under their last name they add one, finish, land on Home and are no longer sent back, and their household is listed under Households with their name; they are removed in afterAll |
| `directory-gender-filter.spec.ts`   | In `/directory` and Group B's directory, a one-group member's Male, Female and All options each show as many people as their count; Male lists only the seeded men in the group and Female only the women, someone with no gender is under All alone, and someone in another group is under none; nothing is written |
| `supper-club.spec.ts`               | A guest at a published table sees their own host's address and not another table's; on Home they see their next supper, with their host's address and what they bring and nothing of another table's, while a member of the group at no table and a member of a group with the Supper club off see no supper on Home, nor does anyone once it is turned off; the group calendar shows no supper; their calendar link carries their own supper's address and not another table's, privately, and once reset the old link returns nothing; a guest sees what their own party brings and not another table's; a member of the group at no table sees no address; both read the group's text about hosting; a waitlisted party sees no table, no address and no list; someone outside the group gets a 404 and none of that text; Supper club is in the menu only of the group that turned it on, and turned off the page is a 404 while the rotation is kept |
| `church-records-copy.spec.ts`       | A church admin connects Rock, sees six people ready to link and one to check first with two possible matches, links the six, locks the name, lets members change mobile phone and anniversary, and refreshes; the refresh function then reads the same Rock with nothing new to copy. A linked member sees the one-time notice until Got it, and never again after a reload; a locked name shows as text with "Managed by your church" and no First name or Last name field; a mobile number they changed shows "Changed in two42" and Use your church's value puts the church's number back, labelled "From your church's records"; a household's primary sees their linked spouse's locked name as "Managed by your church" with no First name field on the edit sheet, and "From your church's records" under the household's anniversary. The fake records server answered every request |
| `church-records-households.spec.ts` | At 390 and 1280 wide the church admin sees the household suggestions under Ready to confirm and Check first, named from two42 only; they confirm the ready ones and turn on suggested children, which the next refresh reads from Rock. A household's primary and spouse each see the children the church's records suggest for their household, with the birthday and no year, while someone in another household sees none; with the children switch off, a suggestion still stored shows to nobody; the primary's Add to household puts the child among the household's people with no birth year stored, they aren't suggested again after a reload, and the refresh function then fetches the child's photo from Rock; the spouse's Dismiss leaves the child dismissed and gone after a reload |
| `church-records-live.spec.ts`       | A church admin choosing Live is told how many details copied from the church's records it removes, and after confirming they are gone and the one a member changed stays. In a church that shows details live, a member's card shows their birthday from the church's records with Don't show, and Birthdays lists them under that month, read from the fake Rock at that moment; with the records unreachable the directory still loads, their card shows "Birthday — Not available right now" and Birthdays says so too; when the live request itself fails, the card says "Details from your church's records: Not available right now" rather than showing no details |
| `church-records-intake.spec.ts`     | While the church sends nobody, profile setup's Contact step has no consent box; the church admin turns on sending new people with a write key and a workflow type the fake Rock lists; a person joining then sees Share my details with the church's office unticked, under the church's name, ticks it and finishes setup, and the fake Rock receives one workflow entry; the church admin sees one person sent |
| `messages-web.spec.ts`              | At 390 and 1280, with the church's Messages switch on, a Group B member has Messages in the menu with "1 unread", opens the Messages page with the count, is offered Message on a person and Group chat on the group's Home; the group's leader and the team's lead turn their chat off and on and its members lose and get back the entry; a team member who isn't its lead and a group member who isn't a leader get no switch; a member of another group gets a 404 on Group B's Home, Details, Teams and team page, sees no chat entry for it and counts nothing from it; with the switch off there is no menu item, Message button, chat entry or switch, and `/messages` is a 404 |

## Adding a spec

Boundaries only. A spec earns its place when loosening a policy, a scope rule,
or a route guard would make it fail; layout, copy and click-through coverage
do not belong here. Before writing one:

1. Pick the seeded persona the boundary is about; add one to
   `fixtures/personas.ts` only if none fits.
2. Set it with `test.use({ persona: "…" })`; use `openAs()` for a second
   actor in the same test or hook.
3. Assert on visible names, options and counts with role and name locators.
   Reach for `data-testid` only where no accessible locator exists.
4. Restore any state the spec mutates in `afterAll`, so a failed assertion
   does not leave the shared local stack drifted.
5. Loosen the rule locally once, watch the spec fail, restore it, and say
   which rule in the PR body.

## Required check

The job is a required check in the "Protect main" ruleset. If it turns flaky,
it is removed from the ruleset, not retried into submission. A run where the
path gate skipped the job still reports green. `supabase start` in the job pulls six images from a public
registry and has already hit a transient "Data limit exceeded" that the CLI
retried through, so diagnose a future flake as registry quota before suspecting
a selector.
