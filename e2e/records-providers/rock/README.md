# Rock RMS test church

Scripts that build a Rock from nothing on a GitHub-hosted Windows runner and
turn it into a known test church for the church records tests. A later
provider adds its own folder beside this one.

**These scripts only ever touch a Rock built in the same run.** The seed
writes people and security rules, so `rock-rest.mjs` refuses any address that
is not the machine itself (`127.0.0.1`, `localhost`, `::1`). Never point them
at Rock's public demo or at a church's Rock.

They run from `.github/workflows/rock-runner-proof.yml`, which is dispatched by
hand and needs no secrets:

```bash
gh workflow run rock-runner-proof.yml --ref <branch>
```

## Order

| Step | Script | What it does |
|---|---|---|
| 1 | `enable-iis.ps1` | IIS with ASP.NET 4.8 and an empty site |
| 2 | `install-sql-server.ps1` | SQL Server Developer |
| 3 | `install-rock.ps1`, `install-rock.mjs` | Rock, through its own web installer. `rock-version.txt` is the version expected; the installer ships its own and a mismatch is a warning |
| 4 | `create-api-key.ps1`, `create-api-key.sql` | Three REST keys, written into Rock's database before it first starts, each in one security role |
| 5 | `call-rock-api.ps1` | Starts Rock and waits for `api/People` to answer |
| 6 | `load-sample-data.mjs` | Rock's own sample data, as Power Tools › Sample Data loads it, for background |
| 7 | `seed-rock.mjs` | The fixtures, the test workflow type and the write role's permissions, through Rock's REST API |
| 8 | `recycle-rock.ps1` | Restarts Rock so it reads the new permissions |
| 9 | `check-rock.mjs` | Reads every fixture back with the read key, probes both keys, writes the output |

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
`rock-fixtures` artifact and shown in the job summary.

`fingerprint` is a hash of every fixture's key, kind, name and the facts read
back from Rock, leaving out Rock's ids. Two fresh installs that hold the same
test church have the same fingerprint, whatever ids Rock handed out.

`problems` lists each fixture or probe that was not as expected; the step
fails when it is not empty.

## Checking a change without Windows

```bash
node --test "e2e/records-providers/rock/*.check.mjs"
```

`seed.check.mjs` runs the seed and the check against a stand-in for Rock held
in memory. That proves the scripts' own logic and nothing about Rock: a change
to a request is only proven by dispatching the workflow.
