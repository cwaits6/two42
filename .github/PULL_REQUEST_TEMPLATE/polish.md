Closes #

<!-- The number of the GitHub issue this finishes, or replace the line with "No ticket".
     For a ticket in Linear, use "Closes T42-N". -->

<!-- Title: fix(<scope>): <issue title, first letter lowercased> -->

## What changes for the person using it

The difference someone will notice — wording, layout, states, readability.

## Change

What changed in code. Name any shared component or token introduced or reused.

## Left untouched

<!-- Optional: issues noticed in this area but left for another ticket. Delete if none. -->

## Screenshots

<!-- Required. Before and after, 390 and 1280 wide, for every page touched. For a phone change, keep the iPhone row; otherwise delete it. -->

| | Before | After |
|---|---|---|
| 390 |  |  |
| 1280 |  |  |
| iPhone |  |  |

## Checklist

- [ ] Copy uses the terms in `CONTEXT.md`; verb+noun labels; sentence case
- [ ] Text ≥ 16px (never < 14px for meaningful content); contrast ≥ 4.5:1; touch targets ≥ 44px
- [ ] Meaning never carried by color alone
- [ ] Empty, loading, and error states read differently from each other
- [ ] `npm run lint` passes locally
- [ ] Docs: the matching `docs-site/content/docs/` page is updated in this PR, or no page needs a change (the maintainer adds the `docs-not-needed` label)

<!-- Schema change — delete this block if the PR adds no migration and removes or renames nothing an installed app version uses. -->
## Schema change

- [ ] At most one other open branch adds migrations; this branch was built and tested on its own local database
- [ ] If `main` gained a migration since this branch started: rebased, this migration renamed to sort last, types regenerated, CI green again
- [ ] Additive, or sequenced add → move → remove (say which step this is): `docs/contributing/database-changes.md`
- [ ] Removes or renames something an installed app version uses? This PR raises `lib/appVersion/minimum.json` to the first version that no longer uses it, or says here why no supported version does
- [ ] pgTAP coverage added or updated; `schema_tenancy_lint.sql` passes
- [ ] `lib/supabase/database.types.ts` regenerated from this branch's own database with the pinned CLI
