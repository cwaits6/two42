# Contributing to two42

Thanks for your interest — contributions are welcome. two42 is open source under **AGPL-3.0**.

## Before you start

- **You don't need permission to start.** Open an issue, a pull request, or both together, whenever you like. Put `Closes #123` in the pull request for the issue it finishes, or `No ticket` if there isn't one.
- For a large change, or one that touches the database, asking in an issue first is optional but can save you work. The maintainer decides what is merged, and a pull request that isn't taken is closed with a reason.
- Working with an AI agent? [`AGENTS.md`](./AGENTS.md) holds the rules it needs.
- If your change adds or changes a screen, include screenshots. They are reviewed as the design before the code.
- How work moves from idea to release: [`docs/contributing/workflow.md`](./docs/contributing/workflow.md).
- Contributions are accepted under the repository's AGPL-3.0 license (inbound = outbound). There is no CLA to sign.

## Workflow

- **Conventional Commits.** Only `fix`, `feat`, `perf`, and breaking changes trigger a release. Use `chore:` / `docs:` / `ci:` for everything else.
- Keep pull requests focused and reviewable.
- Issue titles, labels, and PR templates: [`docs/contributing/issues-and-prs.md`](./docs/contributing/issues-and-prs.md). Product vocabulary: [`CONTEXT.md`](./CONTEXT.md).
- Match the surrounding code — its naming, structure, and comment density.

## License and sign-off

- two42 is under AGPL-3.0 with one additional permission, which lets the phone apps be distributed through the App Store and Google Play: [`LICENSE-EXCEPTION.md`](./LICENSE-EXCEPTION.md). Your contribution comes in under the same license and the same permission. You don't change either file.
- **Sign off every commit** with `git commit -s`. It adds a line like `Signed-off-by: Your Name <you@example.com>`, matching the commit's author. That line certifies the [Developer Certificate of Origin](https://developercertificate.org): you wrote the change, or otherwise have the right to submit it under the project's license.
- The **DCO** check ([DCO2](https://github.com/cncf/dco2)) fails a pull request with a commit that isn't signed off, and its details page lists each commit and how to fix it. To fix commits already pushed, either rewrite them against this repository's `main` (from a fork: `git fetch upstream`, then `git rebase --signoff upstream/main` and `git push --force-with-lease`; this signs off only your own commits), or add one remediation commit that signs off the earlier ones, in the form the check's details page shows.
- Signing commits with a GPG or SSH key is welcome, but it is a different thing: it proves who made the commit, while the sign-off is your statement about the right to contribute it. The check looks only for the sign-off.

## Database & migrations

- Migrations are timestamped SQL in `supabase/migrations/` and must stay **additive**.

## Design & UI

- Follow [`docs/design/DESIGN.md`](./docs/design/DESIGN.md): the wordmark, type, color, and the accessibility floor.
- Plain, functional copy — verb+noun labels, no salesy subtitles.

See also [`AGENTS.md`](AGENTS.md) for repo conventions.
