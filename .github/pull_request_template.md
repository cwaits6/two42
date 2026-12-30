Closes #

<!-- The number of the GitHub issue this finishes, or replace the line with "No ticket".
     For a ticket in Linear, use "Closes T42-N". -->

<!-- Title: <type>(<scope>): <issue title, first letter lowercased>
     Bug, feature, or polish? Use that template instead:
     docs/contributing/issues-and-prs.md#pull-requests -->

## Change

What changed and why it is shaped this way.

## Left untouched

<!-- Optional: adjacent things deliberately not changed. Delete if none. -->

## Tests

What was added or run.

## Checklist

- [ ] `npm run lint` and `npm run guard:tenancy` pass locally
- [ ] Docs: the matching `docs-site/content/docs/` page is updated in this PR, or no page needs a change (the maintainer adds the `docs-not-needed` label)
- [ ] New service-role client or `SECURITY DEFINER` function → documented in `docs/security/service-role-inventory.md`

<!-- Schema change — delete this block if the PR adds no migration and removes or renames nothing an installed app version uses. -->
## Schema change

- [ ] At most one other open branch adds migrations; this branch was built and tested on its own local database
- [ ] If `main` gained a migration since this branch started: rebased, this migration renamed to sort last, types regenerated, CI green again
- [ ] Additive, or sequenced add → move → remove (say which step this is): `docs/contributing/database-changes.md`
- [ ] Removes or renames something an installed app version uses? This PR raises `lib/appVersion/minimum.json` to the first version that no longer uses it, or says here why no supported version does
- [ ] pgTAP coverage added or updated; `schema_tenancy_lint.sql` passes
- [ ] `lib/supabase/database.types.ts` regenerated from this branch's own database with the pinned CLI
