Closes T42-

<!-- Title: fix(<scope>): <ticket title, first letter lowercased> -->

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

## Checklist

- [ ] `npm run lint` and `npm run guard:tenancy` pass locally
- [ ] Docs: the matching `docs-site/content/docs/` page is updated in this PR, or the PR carries the `docs-not-needed` label
- [ ] User-visible error and empty states still distinguish "failed" from "nothing here"

<!-- Schema change — delete this block if the PR adds no migration and removes or renames nothing an installed app version uses. -->
## Schema change

- [ ] This is the only open branch adding migrations
- [ ] Additive, or sequenced add → move → remove (say which step this is): `docs/contributing/database-changes.md`
- [ ] Removes or renames something an installed app version uses? This PR raises `lib/appVersion/minimum.json` to the first version that no longer uses it, or says here why no supported version does
- [ ] pgTAP coverage added or updated; `schema_tenancy_lint.sql` passes
- [ ] `lib/supabase/database.types.ts` regenerated with `npm run db:types`
