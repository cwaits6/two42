# Contributing to two42

Contributions are welcome: bug reports, ideas, documentation and code. two42 is open source under **AGPL-3.0**.

## Report a bug or suggest something

Open a [GitHub issue](https://github.com/cwaits6/two42/issues/new/choose). The form asks what is wrong or missing, and who it affects. Only the fields marked with a star are required.

Report a security problem to the address in [`SECURITY.md`](./SECURITY.md), not in a public issue.

## Send a change

1. **Fork the repository and run it locally.** Follow [Run it locally](./README.md#run-it-locally) in the README. For the phone app, follow [`mobile/README.md`](./mobile/README.md).
2. **Make the change on a branch.** Match the code around it, and keep one change to one pull request. Coding agents read [`AGENTS.md`](./AGENTS.md), which holds the detailed rules for people too.
3. **Run the checks:** `npm run lint`, `npm run test:run` and `npm run guard:tenancy`. [Local workflow](https://docs.two42.io/docs/develop/local-workflow) lists the others and when you need them.
4. **Sign off each commit** with `git commit -s` ([why](#license-and-sign-off)).
5. **Open a pull request against `main`** and fill in the template:
   - The first line is `Closes #123`, with the number of the issue it finishes, or `No ticket` if there is no issue.
   - The title looks like `fix(directory): keep member rows on one line on phones`. [Pull requests](./docs/contributing/issues-and-prs.md#pull-requests) lists the types and areas.
   - If it changes a screen, include screenshots from before and after.
   - If it changes something people see, update the matching page in `docs-site/content/docs/`. If no page needs a change, say so, and the maintainer adds the label that check asks for.

For a large change, or one to the database, an issue first can save you work. It's optional.

## What happens next

The maintainer reviews the pull request and decides whether to merge it. One that isn't taken is closed with a reason. Checks that need the project's secrets are skipped on a fork, so you don't need to fix those. A merged change goes out in the next release.

You may see ids such as `T42-114` in pull requests and commits. They are tickets in the maintainer's private planning tool, and you don't need one.

## License and sign-off

- two42 is under AGPL-3.0 with one additional permission, which lets the phone apps be distributed through the App Store and Google Play: [`LICENSE-EXCEPTION.md`](./LICENSE-EXCEPTION.md). Your contribution comes in under the same license and the same permission, and there is no CLA to sign. You don't change either file.
- **Sign off every commit** with `git commit -s`. It adds a line like `Signed-off-by: Your Name <you@example.com>`, matching the commit's author. That line certifies the [Developer Certificate of Origin](https://developercertificate.org): you wrote the change, or otherwise have the right to submit it under the project's license.
- The **DCO** check ([DCO2](https://github.com/cncf/dco2)) fails a pull request with a commit that isn't signed off, and its details page lists each commit and how to fix it. To fix commits already pushed, either rewrite them against this repository's `main` (from a fork: `git fetch upstream`, then `git rebase --signoff upstream/main` and `git push --force-with-lease`; this signs off only your own commits), or add one remediation commit that signs off the earlier ones, in the form the check's details page shows.
- Signing commits with a GPG or SSH key is welcome, but it is a different thing: it proves who made the commit, while the sign-off is your statement about the right to contribute it. The check looks only for the sign-off.

## Database changes

- Migrations are timestamped SQL in `supabase/migrations/` and must stay **additive**, because phone apps already installed use the same database: [`docs/contributing/database-changes.md`](./docs/contributing/database-changes.md).
- Every table keeps each church's data apart. Read [Multi-tenancy](./AGENTS.md#multi-tenancy-org_id) in `AGENTS.md` before you add or change one.

## Design & UI

- Follow [`docs/design/DESIGN.md`](./docs/design/DESIGN.md): the wordmark, type, color, and the accessibility floor.
- Plain, functional copy: verb+noun labels, no salesy subtitles.
- Use the product's words, such as household and church admin: [`CONTEXT.md`](./CONTEXT.md).
