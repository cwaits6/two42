Closes #

<!-- The number of the GitHub issue this finishes, or replace the line with "No ticket".
     For a ticket in Linear, use "Closes T42-N". -->

<!-- Title: feat(<scope>): <issue title, first letter lowercased> -->

## What someone can do now

The new behavior, from the person's side. Who (member / leader / church admin / operator) and where.

## Change

How it's built, and why it is shaped this way.

## Left untouched

<!-- Optional: adjacent things deliberately not changed. Delete if none. -->

## Tests

What was added or run. If this moves a boundary a signed-in member can see (RLS on people or content, the group frame, directory scope), name the e2e spec in `e2e/` that asserts it.

## Screenshots

<!-- Required for any UI. Before and after, 390 and 1280 wide, for every page touched. For a new page, leave Before empty. For a phone change, keep the iPhone row; otherwise delete it. -->

| | Before | After |
|---|---|---|
| 390 |  |  |
| 1280 |  |  |
| iPhone |  |  |

## Checklist

- [ ] `npm run lint` and `npm run guard:tenancy` pass locally
- [ ] Docs: the matching `docs-site/content/docs/` page is updated in this PR, or no page needs a change (the maintainer adds the `docs-not-needed` label)
- [ ] Copy uses the terms in `CONTEXT.md`
- [ ] Empty, loading, and error states exist and read differently from each other
- [ ] New service-role client or `SECURITY DEFINER` function → documented in `docs/security/service-role-inventory.md`

<!-- Schema change — delete this block if the PR adds no migration and removes or renames nothing an installed app version uses. -->
## Schema change

- [ ] At most one other open branch adds migrations; this branch was built and tested on its own local database
- [ ] If `main` gained a migration since this branch started: rebased, this migration renamed to sort last, types regenerated, CI green again
- [ ] Additive, or sequenced add → move → remove (say which step this is): `docs/contributing/database-changes.md`
- [ ] Removes or renames something an installed app version uses? This PR raises `lib/appVersion/minimum.json` to the first version that no longer uses it, or says here why no supported version does
- [ ] pgTAP coverage added or updated; `schema_tenancy_lint.sql` passes
- [ ] `lib/supabase/database.types.ts` regenerated from this branch's own database with the pinned CLI
