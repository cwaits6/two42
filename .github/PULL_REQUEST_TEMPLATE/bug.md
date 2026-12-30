Closes #

<!-- The number of the GitHub issue this finishes, or replace the line with "No ticket".
     For a ticket in Linear, use "Closes T42-N". -->

<!-- Title: fix(<scope>): <issue title, first letter lowercased> -->

## What was wrong

What the person saw, and how to reproduce it.

## Root cause

Why it happened — the actual defect, not the symptom.

## Fix

What changed, and why this is the right place to fix it.

## Left untouched

<!-- Optional: related problems noticed but not fixed here, with a ticket if one was opened. Delete if none. -->

## Tests

- [ ] A test that fails before this change and passes after it: `<path>`
- [ ] Other suites run:

## Screenshots

<!-- Required when the fix changes what someone sees. Before and after, 390 and 1280 wide. For a phone change, keep the iPhone row; otherwise delete it. Delete this section if nothing visible changed. -->

| | Before | After |
|---|---|---|
| 390 |  |  |
| 1280 |  |  |
| iPhone |  |  |

## Checklist

- [ ] `npm run lint` and `npm run guard:tenancy` pass locally
- [ ] Docs: the matching `docs-site/content/docs/` page is updated in this PR, or no page needs a change (the maintainer adds the `docs-not-needed` label)
- [ ] User-visible error and empty states still distinguish "failed" from "nothing here"

<!-- Schema change — delete this block if the PR adds no migration and removes or renames nothing an installed app version uses. -->
## Schema change

- [ ] At most one other open branch adds migrations; this branch was built and tested on its own local database
- [ ] If `main` gained a migration since this branch started: rebased, this migration renamed to sort last, types regenerated, CI green again
- [ ] Additive, or sequenced add → move → remove (say which step this is): `docs/contributing/database-changes.md`
- [ ] Removes or renames something an installed app version uses? This PR raises `lib/appVersion/minimum.json` to the first version that no longer uses it, or says here why no supported version does
- [ ] pgTAP coverage added or updated; `schema_tenancy_lint.sql` passes
- [ ] `lib/supabase/database.types.ts` regenerated from this branch's own database with the pinned CLI
