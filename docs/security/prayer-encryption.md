# Prayer request encryption

Prayer requests reveal health, family and faith. The database stores a
request's text only as ciphertext, and an anonymous request stores no author,
only a keyed hash. The keys live in the server environment, outside the
database. Members see the same wall they always did; the server opens the text
and recognises authors before a page renders.

## Who can read what

- **The operator holds the keys.** Anyone with the keys and database access,
  the operator included, can open every request and can identify the author of
  an anonymous request by recomputing the hash for each person in the church.
  Nothing here stops that, and no copy, policy or page may say otherwise.
- **A database copy without the keys** (a leaked dump, a backup, the Supabase
  dashboard) shows no request text and no author of an anonymous request. It
  still shows who wrote a by-name request, which group a request is in, when it
  was posted and answered, and who prays for it.
- **Members** read through the app, as before: the text of every request in
  their groups that the database lets them read, the name on a by-name request
  where the directory rules show it, and "You" on their own requests,
  anonymous ones included. A request shared with the group's prayer team
  reaches only its poster and the team's members: leaders and church admins
  not on the team read nothing of it, its comments or its praying count.
- **The server opens only what the database returns.** Every route that reads
  a request reads it as the signed-in person (the request client), so the
  `prayer_requests` read policy, prayer-team rule included, alone decides who
  reads a request. The routes then write with the service key, keyed to the id
  the request client returned.
- Rows written before the conversion keep plaintext `body` and, if anonymous,
  `author_id` until `scripts/encrypt-prayer-requests.mjs` has run (see
  [Converting existing rows](#converting-existing-rows)).

## What is stored

| Column | Holds |
|--------|-------|
| `body_ciphertext` | `v1.<key id>.<iv>.<ciphertext and tag>`: AES-256-GCM, a random 96-bit IV per write, base64url parts. The additional data is `<org_id>:<request id>`, so text copied onto another row or into another church fails to open. |
| `author_hash` | Anonymous requests only: `h1.<key id>.<mac>`, HMAC-SHA256 over `<request id>:<author id>`. Keyed on the request id, so two requests by one person share no stored value. |
| `author_id` | By-name requests only. Anonymous requests store none. |
| `body` | Plaintext, on rows not yet converted. The app never writes it. |

The key id is the first 8 hex characters of SHA-256 over a fixed label and
the master key. It is the same on every row sealed with that key, so it links
nothing, and it tells the current key from the previous one during a rotation.

Check constraints require exactly one text form and one author form on every
row, and an author on every by-name row. No client role can write the table;
the routes under `app/g/[groupId]/prayer/requests/` are the only writers in
the app, so a browser can never store text the server did not seal.

## Comments

Comments on a request (`prayer_comments`) are sealed the same way, with the
same keys, the comment's own id in place of the request id: `body_ciphertext`
is a `v1` envelope whose additional data is `<org_id>:<comment id>`. A comment
posted with "Hide my name" stores no `writer_id`, only `writer_hash`, an `h1`
HMAC over `<comment id>:<writer id>`, so it shows as Anonymous to everyone,
leaders and church admins included. There is no plaintext column.

Clients hold SELECT on the table and nothing else, and the read policy
("Readers of a request read its comments") lets a person read a comment only
on a request they can read, so a request's audience, prayer team included,
always applies to its comments. A private comment ("only the person who
asked") is readable through it only by its named writer and the named person
who posted the request. Two of a private comment's readers are known only by
hash, which the database cannot compute: a writer who hid their name, and the
person who posted an anonymous request. So the prayer page reads comments in
two parts, merged by id:

- with the request client, every comment the database lets the viewer read
  (`readCommentRows()` in `lib/prayer/commentThread.ts`);
- on the service key, only the private comments the database can't judge
  (`readHashOnlyPrivateComments()`): those under a hidden name and, on an
  anonymous request, every private one. That read is filtered on the viewer's
  church and on exactly the request ids the request client returned for the
  wall in the same render, so it can never reach a comment on a request the
  viewer can't read.

`openComments()` then decides:

- a comment for the group reaches everyone who can see the request;
- a private comment reaches only its writer and the person who posted the
  request, each recognised by hash where they are anonymous, and is dropped
  before its text is opened for anyone else, a leader or church admin included;
- the writer, the person who posted the request and whoever moderates the
  request can delete a comment, through
  `app/g/[groupId]/prayer/requests/[requestId]/comments/[commentId]/route.ts`.
  Nobody edits one.

Who moderates is the database's call: `can_moderate_prayer_request()` is true
for the prayer permission (leaders hold it) on a whole-group request and for the
prayer team's lead on a prayer-team request, and `prayer_wall.can_moderate`
carries it to the routes. The comment routes read the request with the request
client first and answer 404 when it returns nothing, so nobody outside a
request's audience can add or delete a comment on it. The delete route reads
no comment: it deletes by id with the writer's `writer_id` or one of their
possible writer hashes (`authorHashes()`) as a predicate, unless the caller
posted or moderates the request.

A comment's text that fails to open fails the prayer page, as request text
does. Deleting a request deletes its comments; deleting a person is below.

## Who can change or delete a request

The routes under `app/g/[groupId]/prayer/requests/[requestId]/` decide, on the
row the request client returned:

- **Marking answered** is the author's alone, anonymous requests included: the
  server recognises them by the hash. A moderator gets the same 404 as a
  request that does not exist.
- **The text and the name on a request are not changed after posting.** No
  screen on the web or in the iPhone app offers it; to fix a request, its
  author deletes it and posts it again. The `PATCH` route still accepts new
  text and a switch between by-name and anonymous from the author, and from no
  one else.
- **Deleting** is the author's, and on a whole-group request also whoever
  moderates it, anonymous requests included; deleting one tells them nothing
  about who posted it. On a prayer-team request `can_moderate` is true for the
  team's lead, who deletes its comments but not the request: the route answers
  404, and neither the web nor the iPhone app offers Delete there.

## The keys

| Variable | Purpose |
|----------|---------|
| `PRAYER_BODY_KEY` | Seals and opens request text. |
| `PRAYER_AUTHOR_KEY` | Keys the anonymous author hash. |
| `PRAYER_BODY_KEY_PREVIOUS`, `PRAYER_AUTHOR_KEY_PREVIOUS` | Set only during a rotation. |

Each is 32 random bytes in base64: `openssl rand -base64 32`. Each church
gets its own keys, derived with HKDF-SHA256 from the master key and the
church's id, so a key for one church opens nothing in another.

They are separate so that each can be rotated, or lost, without the other:
losing the author key costs recognition only, losing the body key costs text.

Keep two copies of every key outside the hosting provider, for example the
password manager and an offline copy. Backups of the database are only as
readable as the keys you keep for them.

## When a key is missing or wrong

The server reads the keys from its environment on every request. A missing or
malformed key (not exactly 32 bytes of base64) counts as missing. Leaving a
`_PREVIOUS` key unset is fine, but one that is set and malformed fails the
same way as a missing current key, on every prayer surface of every church:
check the prayer page after setting one.

- **The prayer page** shows its failed state, never ciphertext and never an
  empty wall. So does a page holding any request whose text fails to open,
  which is what a wrong body key causes.
- **Home** shows its prayer section as failed, never empty. The rest of the
  page, "New in the group" included, still shows; answered requests are left
  out of it.
- **Posting, marking answered, editing and deleting** return 503 and the
  board's usual error message.
- **Account download and account deletion** fail when a key is missing,
  rather than leave a person's anonymous requests out of the file or behind in
  the database.
- **A wrong author key** cannot be detected: a hash under another key matches
  no one, so authors are not recognised on their anonymous requests or
  hidden-name comments until the right key is back. Under it, account
  download leaves the person's anonymous requests and hidden-name comments
  out, and account deletion goes ahead without them: they stay,
  nobody's, until whoever moderates the group's prayer deletes them, the
  church's retention period removes them or an operator deletes them (see
  "Deleting an orphaned request").

**Production** must have both keys. **Preview deployments** carry no service
secrets by design, the prayer keys included, so on a preview the prayer page
and Home's prayer section show their failed state, and every route that needs
the service key already fails there. **Locally**, put your own keys in
`.env.local`; the Playwright specs read them from there to open what the app
stored. CI generates fresh keys for each run.

## Converting existing rows

`scripts/encrypt-prayer-requests.mjs` seals every plaintext `body`, replaces
each anonymous row's `author_id` with its hash, and, during a rotation, moves
text and hashes onto the current keys. The database cannot do this itself,
because the keys are not in it.

```bash
export SUPABASE_URL=https://<project>.supabase.co
export SUPABASE_SECRET_KEY=<service key>
export PRAYER_BODY_KEY=<key> PRAYER_AUTHOR_KEY=<key>
node scripts/encrypt-prayer-requests.mjs            # dry run: counts per church
node scripts/encrypt-prayer-requests.mjs --apply    # converts
node scripts/encrypt-prayer-requests.mjs            # should report only noop
```

During a rotation, also export the `_PREVIOUS` key.

`--org <uuid>` limits it to one church.

**What the dry run proves.** It opens every sealed row, so it proves the
**body key** before anything is written. If any sealed row fails to open,
`--apply` writes nothing in any church and exits non-zero, so a wrong body key
never leaves rows sealed under two keys. A hash cannot be opened, so the only
proof of the **author key** is a hash the app wrote under it. The script prints
the id of each key it was given (`body key <id>, author key <id>`), and writes
no author hash (`hash` or `rehash`) until some request in a church the run
covers already holds one under the printed author key id. With `--org`, that
means a request in that church. Until then those rows are held: the
dry run and `--apply` report `<n> held` per church and exit non-zero, and
`--apply` still converts everything else. A hash under the `_PREVIOUS` key
proves nothing about the current one, and neither does no hash at all.

So on a first conversion, or after setting a new author key, prove the key
first: post one anonymous request through the deployed app, in the church you
pass to `--org` if you pass one, check that

```sql
select distinct split_part(author_hash, '.', 2) from public.prayer_requests
where author_hash is not null; -- add: and org_id = '<uuid>' when you pass --org
```

returns the printed author key id, run the dry run (nothing should be held),
run `--apply`, and then delete the request you posted. If the id is not there,
the key you exported is not the app's: stop.

On a first conversion, `unmatched` also means the author key is wrong: stop,
and do not run `--apply`. The same goes for `unmatched` on a request posted
since the deploy. Outside the end of an author rotation or a lost author key,
it is never expected.

The script never sets
`updated_at`, so a converted request does not look newly answered on Home.
Each write is guarded on the `updated_at` it read; a row the app changed in
the meantime is counted and left for the next run. It prints counts only,
never request text or anyone's id, and exits non-zero when anything is left:
`error` (text that does not open with the configured keys) or a write that
lost a race, or a row held as above. `unmatched` (an anonymous hash
under an old author key that matches no one; see below) is reported but does
not change the exit code: once an author rotation has finished or an author
key is lost, nothing can change it, and the script still moves that row's text
onto the current body key.

Afterwards, this should return 0:

```sql
select count(*) from public.prayer_requests
where body is not null or (is_anonymous and author_id is not null);
```

## Rolling back

The migration stays applied. Once it is applied, do not deploy a build from
before this release, whether or not any request is sealed yet: that build
writes through grants the migration revoked, so posting, editing, marking
answered and deleting all fail, and once a request is sealed it also shows that
request's text blank. Fix forward, or restore the backup taken before the
upgrade together with that build.

Between deploying this release and applying its migration, the prayer page and
Home still show every request, but posting, marking answered and editing fail
with the board's usual error message until the migration is applied.

## Rotating a key

Rotate one key at a time.

**The body key**

1. Generate a new key and store its two copies.
2. In Production set `PRAYER_BODY_KEY_PREVIOUS` to the old key and
   `PRAYER_BODY_KEY` to the new one, and redeploy. New writes use the new key;
   old rows still open.
3. Run the script, which covers comments as well as requests: a dry run
   shows `reencrypt` for every old row and
   nothing held, then
   `--apply`, then a dry run showing only `noop` (and `unmatched` only for
   anonymous requests and hidden-name comments an earlier author rotation or
   a lost author key left), exiting 0.
4. Remove `PRAYER_BODY_KEY_PREVIOUS` and redeploy.
5. Keep the old key for as long as you keep backups taken before step 3; they
   hold text sealed with it.

**The author key**

The same steps with `PRAYER_AUTHOR_KEY` and `PRAYER_AUTHOR_KEY_PREVIOUS`, and
before step 3 prove the new key as in "What the dry run proves": until a
request holds a hash under it, every `rehash` is held. A hash carries only its key id, not its author, so the script finds each
anonymous request's author by trying every person in the church under the
previous key, and rehashes under the new one. A request whose author is no
longer in the church reports as `unmatched`; it stays anonymous and nobody's
until whoever moderates the group's prayer deletes it, retention removes it or
an operator deletes it. The script reports it as `unmatched` on
every run from then on, and it no longer stops a body-key rotation.
Hidden-name comments are rehashed and reported the same way: one whose writer
is no longer in the church is `unmatched`, and stays, nobody's, until its
request goes or the person who asked or whoever moderates the request deletes it.

## Losing a key

**The author key.** Nobody is recognised as the author of any anonymous
request or the writer of any hidden-name comment: those requests lose "You"
and My requests, and their authors can no longer mark them answered or delete
them; those comments lose "You" and their writers can no longer delete them.
The text stays readable. Account deletion can no longer find them, so the
requests stay until whoever moderates the group's prayer deletes them, the
church's retention period removes them or an operator deletes them (see
"Deleting an orphaned request"), and the comments stay until
their request goes or the person who asked or whoever moderates the request deletes them.
Set a new key; new anonymous requests work normally, and the script reports
the old requests and hidden-name comments as `unmatched` on every run from
then on, without failing. Any
author hash still to write is held until a request holds a hash under the new
key, that is, until someone posts an anonymous request.

**The body key.** The text of every request sealed with it is gone; no one can
recover it without a copy of the key. Every group holding such a request shows
the prayer page and Home's prayer section in their failed state until the key
is restored. If it cannot be restored, deleting the requests sealed with the
lost key (their `body_ciphertext` starts with `v1.<its key id>.`) brings those
pages back.

## Deleting a person

No foreign key reaches an anonymous request stored as a hash. Account
deletion (`deletePerson()` in `lib/account/deletion.ts`) reads the church's
hashed anonymous requests, matches the person's with the key, and passes their
ids to `delete_person()`, which deletes them in the same transaction as the
rest. Their hidden-name comments are found
the same way, by their writer hash, and passed as `_hidden_comment_ids`; named
comments go with the profile, and comments on the person's requests with
those requests. A request or comment the person posts between that read and
the commit stays; their login is gone by then, so it cannot happen twice. A login deleted outside the
app, for example from the Supabase dashboard, leaves that person's hashed
anonymous requests and hidden-name comments behind, unnamed, until whoever
moderates the group's prayer deletes the requests, retention removes them or
an operator deletes them; a comment goes with its request, or sooner if the
person who asked or whoever moderates the request deletes it.

"I'm praying" taps (`prayer_responses`) need no key and no code:
`delete_person()` never names the table. The person's own taps go with their
profile, and the taps other people left on their requests go with those
requests, both by `on delete cascade` foreign keys, so the count on every
other request they prayed for drops by one. Other people's taps on other
requests stay. `supabase/tests/prayer_taps_deletion_suite.sql` proves it.

## Deleting an orphaned request

A whole-group request nobody is recognised on can be deleted from the prayer
page by a leader or a member with Moderate prayer. A prayer-team request is
always by name and goes with its author's profile, so it is never orphaned.
What nobody deletes stays until the church's retention period removes it; a church with
retention off keeps it. To remove one with SQL instead, find its id from what
the card shows. The group's id is in the prayer page's
address (`/g/<group uuid>/prayer`), and
`select org_id from public.groups where id = '<group uuid>';` gives its
church. List that group's anonymous requests with the fields a card shows:

```sql
select id, created_at, is_answered from public.prayer_requests
where org_id = '<church uuid>' and group_id = '<group uuid>' and is_anonymous
order by created_at desc;
```

Match the card's post time and Answered badge to one row. After losing the
author key, add `and author_hash like 'h1.<lost key id>.%'` to keep only the
requests nobody can be recognised on. If more than one row still matches, do
not guess, since a delete cannot be undone short of the backup: leave it to
retention. Otherwise delete that one row, scoped to its church:

```sql
delete from public.prayer_requests
where org_id = '<church uuid>' and id = '<request uuid>';
```
