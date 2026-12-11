# Rock RMS test church

Scripts that build a Rock from nothing on a GitHub-hosted Windows runner and
turn it into a known test church for the church records tests. A later
provider adds its own folder beside this one.

**These scripts only ever touch a Rock built in the same run.** The seed
writes people and security rules, so `rock-rest.mjs` refuses any address that
is not the machine itself (`127.0.0.1`, `localhost`, `::1`). Never point them
at Rock's public demo or at a church's Rock.

They run from `.github/workflows/rock-runner-proof.yml`, which runs nightly
and when dispatched, never on a pull request, and needs no secrets:

```bash
gh workflow run rock-runner-proof.yml --ref <branch>
```

## Order

| Step | Script | What it does |
|---|---|---|
| 1 | `enable-iis.ps1` | IIS with ASP.NET 4.8 and an empty site |
| 2 | `install-sql-server.ps1` | SQL Server Developer |
| 3 | `install-rock.ps1`, `install-rock.mjs` | Rock, through its own web installer. `rock-version.txt` is the version expected. The installer ships one version and can't be told which, so the file says what it ships (18.4.1) and a mismatch fails the build |
| 4 | `create-api-key.ps1`, `create-api-key.sql` | Three REST keys, written into Rock's database before it first starts, each in one security role |
| 5 | `call-rock-api.ps1` | Starts Rock and waits for `api/People` to answer |
| 6 | `load-sample-data.mjs` | Rock's own sample data, as Power Tools › Sample Data loads it, for background |
| 7 | `seed-rock.mjs` | The fixtures, the test workflow type and the write role's permissions, through Rock's REST API |
| 8 | `recycle-rock.ps1` | Restarts Rock so it reads the new permissions |
| 9 | `check-rock.mjs` | Reads every fixture back with the read key, probes both keys, writes the output |
| 10 | `record-rock.mjs` | Makes every call in `scenario.mjs` with two42's own Rock code and keeps what Rock answered about the fixtures |
| 11 | `compare-recordings.mjs` | Compares the shape of what was just recorded with `recordings/` and fails on a difference. Makes no request |

`show-diagnostics.ps1` and `write-summary.ps1` run at the end whatever
happened. `RockProof.psm1` holds what the PowerShell steps share.

## The keys

All three are generated in the run, masked in its log, and gone with the
runner. None is committed, and none is in the file a run publishes.

| Key | Security role | Used for |
|---|---|---|
| Seed (`ROCK_PROOF_API_KEY`) | RSR - Rock Administration | Creating the fixtures. Not part of the output |
| Read (`ROCK_PROOF_READ_KEY`) | two42 read church records, created by the run with View on only the controllers two42 reads | The requests two42 makes to read a church's records |
| Write (`ROCK_PROOF_WRITE_KEY`) | two42 send new people, created by the run | Starting the test workflow type, and nothing else |

The write role holds exactly the three permissions in
`docs/integrations/church-records.md`, "The write key's user and role": Edit on
the action `POST api/Workflows/WorkflowEntry/{WorkflowTypeId}`, View on the
WorkflowTypes controller, and View on the test workflow type.

Rock refuses security role membership over its REST API, which is why the keys
and their roles are written with SQL and everything else goes through REST.

## The fixtures

`fixtures.mjs` is the test church as data: each fixture's key, its invented
name and what makes it the case it is. Tests find a fixture by its key.

| Case | Fixture keys |
|---|---|
| A married couple with an anniversary | `coupleSpouseA`, `coupleSpouseB`, `coupleFamily` |
| Children with birthdays, graduation years and photos | `coupleChildA`, `coupleChildB` |
| An inactive person | `inactivePerson` |
| A deceased person | `deceasedPerson` |
| Two people with the same name | `sameNameA`, `sameNameB` |
| An unlisted phone number | `unlistedMobile`, beside `listedHome`, both on `unlistedPhonePerson` |
| A listed mobile number | `listedMobile`, on `coupleSpouseA` |
| A mailing location that differs from the home location | `homeAddress`, `mailingAddress`, both on `twoAddressFamily` |
| A person who moves between families | `movedPerson`, from `movedFromFamily` to `movedToFamily` |
| A household split across two families | `splitHouseholdChild`, in `splitFamilyA` and `splitFamilyB` |
| A pending person, by record status | `pendingRecordPerson` |
| A pending person, by family member status 2 | `pendingMemberPerson`, in `pendingMemberFamily` |
| A workflow type that stores FirstName, LastName, Email and Phone | `intakeWorkflowType` |

Every name is invented for this folder, every email is on `example.com`, every
phone number is in the 555-01xx range kept for fiction, and each photo is a
flat colour square made in code. Nothing comes from Rock's demo.

A child's birth and graduation years are counted from the year of the run, so
the children stay children.

## The output

`check-rock.mjs` writes two files to the runner's temporary folder.

`rock-seed.json` is for a test run on the same machine. It is printed to the
log, where both keys appear masked, and is never uploaded:

```json
{
  "rockVersion": "19.9",
  "baseUrl": "http://127.0.0.1:8080/",
  "workflowTypeId": 12,
  "fixtures": {
    "coupleSpouseA": {
      "kind": "person",
      "name": "Osric Quillfeather",
      "personId": 301,
      "facts": { "family": "coupleFamily", "married": true, "anniversary": "2009-06-20" }
    }
  },
  "fingerprint": "…",
  "probes": [{ "key": "read", "request": "POST /api/People", "expected": "refused", "status": 401, "ok": true }],
  "problems": [],
  "keys": { "read": "…", "write": "…" }
}
```

`rock-fixtures.json` is the same without `keys`. It is uploaded as the run's
`rock-fixtures` artifact and shown in the job summary; the recorder writes it
again, without `baseUrl`, beside the recordings.

`fingerprint` is a hash of every fixture's key, kind, name and the facts read
back from Rock, leaving out Rock's ids. Two fresh installs that hold the same
test church have the same fingerprint, whatever ids Rock handed out.

`problems` lists each fixture or probe that was not as expected; the step
fails when it is not empty.

## The recordings

`recordings/` is what the Playwright suite's fake church records server
(`../server.mjs`) replays on every pull request. It is the output of step 10
from one run of the workflow, committed as it was written.

`scenario.mjs` lists what the church records specs do: the church they build
in two42, named from the fixtures, and each call their flows cause. The
recorder makes those calls against the run's Rock through
`supabase/functions/_shared/rock-client.ts` and the code built on it, so a
recording is of a request two42 really makes.

What is kept from each exchange: the method, the path, the decoded query, which
key was used (`read`, `write`, `none` or `wrong`, never the key), the status,
the content type and the body. What is not: every header, the address, and any
row of a reply that isn't a fixture's, which drops Rock's sample data and its
built-in people. Rock's defined values are its own lookup lists and are kept.
The recorder refuses to write a file in which either key, the run's address or
the runner's name appears. `rock-fixtures.json` sits beside the recordings and
gives the specs each fixture's Rock id; every recording carries its
`fingerprint`.

To record again, from a branch that is on GitHub:

```bash
e2e/records-providers/rock/record.sh
```

It dispatches the workflow on the branch, waits about a quarter of an hour,
replaces `recordings/` with the run's `rock-recordings` artifact and runs the
check below. Its run skips step 11, so it ends green and can be downloaded
when Rock's replies have changed. Review the diff and commit it. Record again after changing
`scenario.mjs`, `fixtures.mjs`, a request two42 makes of Rock, or
`rock-version.txt`.

Rock's ids differ from one install to the next, so a new recording changes
every id; the specs read ids from `rock-fixtures.json` and never write one
down. Children's birth and graduation years are counted from the year of the
recording.

## Drift check

Every pull request is tested against `recordings/`, so a reply Rock has
changed would go unnoticed until a church's Rock sent it. Step 11 catches
that: each nightly run, and each dispatched one unless `compare` is turned
off, compares what it just recorded with the committed recordings.

It compares shape, and a difference in any of these fails the run:

- a recording file or a request that is new or gone, which is also how a
  list walked in more or fewer pages shows up;
- a reply's status, content type or kind of body (JSON, text, a JPEG);
- in a JSON reply, each field's name and type, at any depth, whether a field
  is on every row or only some, and how many rows each list has (a list
  inside rows is compared row by row, in any order, so rows that move from
  one parent to another count);
- the request itself: the key's role, the method, the path with its ids
  masked, the query's parameter names, and what `$select`, `$expand`,
  `$orderby`, `$top` and `$skip` say.

It never compares a value. Rock hands out new ids, guids and times on every
install, so those, names, the count of dropped rows and `$filter` can't fail
it. The types are null, boolean, number, string, date-time, guid, object and
list; a date-time is one type however many fraction digits it has, and null
agrees with any type, since Rock sends null for an empty field. That leaves
one gap: a field the recording has only as null has no fields under it to
compare, so when Rock fills it with an object or a list, what that object
or list holds is not checked at any depth. Record again with the field
filled to bring it under the check. A different
Rock version is stated in the report and is not a difference by itself. A
different test church (`fingerprint`) is reported alone, since nothing else
would mean anything.

Each difference is one line that names the recording, the request and the
field, in the run's log, its summary and the `rock-drift` artifact:

```text
locations.json refresh-first-10: field removed: Street2 (the recording has it, Rock no longer sends it)
people.json suggest-2 (2): field added: Gender (Rock sends it, the recording doesn't have it)
people.json refresh-first-3: field changed: BirthYear: number -> string
workflow-types.json destinations-2: the request added (this run made it, no recording has it)
groups.json refresh-first-7: the request changed: $top: 4 -> 5
```

`(2)` is the second request of that name in the file.

The nightly run keeps one issue, "Rock's replies drifted from the
recordings". The first run that finds a difference opens it, each later one
rewrites it with that night's list, and the first run that finds none closes
it. A run that breaks before the comparison is red and leaves the issue
alone. A dispatched run touches the issue only with `-f report_issue=true`.

When it fails:

1. Read the list. "The request changed" or a request added or removed with
   no change in Rock means two42 asks differently and the recordings were
   not made again; the rest is Rock.
2. Record again with `record.sh` and review the diff.
3. Fix what reads a reply that changed, under `supabase/functions/_shared/`
   and `lib/integrations/rock/`, until the church records specs pass on the
   new recordings, and commit both together.

A newer Rock from the installer stops the build earlier, at step 3, with
"Expected Rock 18.4.1; the installer installed Rock …", before anything is
compared and without touching the issue. Set `rock-version.txt` to the
version installed on a branch and dispatch the workflow there: that run
compares the new Rock's replies with the recordings and lists what changed.
Then follow the steps above on the same branch.

## Checking a change without Windows

```bash
node --test "e2e/records-providers/rock/*.check.mjs"
```

`recordings.check.mjs` makes the scenario's calls again with the recordings as
Rock: every request must find its recording, and the files written must equal
the ones committed. It fails when two42 starts asking Rock for something that
was never recorded.

`compare-recordings.check.mjs` holds the drift check to the rules above on
the committed recordings: other ids, guids, times and names are no
difference, and a field taken out is named with its recording.

`seed.check.mjs` runs the seed and the check against a stand-in for Rock held
in memory (`rock-stand-in.mjs`). That proves the scripts' own logic and nothing about Rock: a change
to a request is only proven by dispatching the workflow.
