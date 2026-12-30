# Issues, projects, and pull requests

**Contributing from outside the project?** Start with [`CONTRIBUTING.md`](../../CONTRIBUTING.md). From this page you need only the **Type** table under [Labels](#labels) and [Pull requests](#pull-requests), for the title and the template. Where it says "ticket", read "GitHub issue". The maintainer adds the labels.

The rest is how the maintainer and their agents write tickets. Tickets live in Linear (team **two42**, key `T42`), a private planning tool. A GitHub issue is copied into Linear as a ticket, but a ticket made in Linear is not copied to GitHub. A ticket and an issue that are already linked stay in step both ways, so an edit to that ticket, or a reply in its synced comment thread, is public.

How a ticket moves from Triage to Todo, and how a release is planned: [`workflow.md`](workflow.md).

Use the words in [`CONTEXT.md`](../../CONTEXT.md) in titles and bodies — the ticket's vocabulary becomes the PR's, and the PR's becomes the product's.

---

## Projects

A project is a body of work with an end state, and about four or more tickets. Fewer than that is just tickets. Name it so it is recognizable months later from the name alone.

- **Name the outcome or the system**, the way you'd say it out loud: 2–5 words, sentence case. `App-wide polish`, `Group model v2`, `Self-hosting kit`.
- **Never** put ticket ids, dates, phase numbers, or catch-alls (`Misc`, `Cleanup`, `Stuff`) in the name.
- Add `v2`, `v3` only when the project replaces an existing system wholesale.
- **Summary** (the one-line field): `Done when …` — one sentence.
- **Description** sections: `Goal`, `Scope`, `Out of scope`, `Milestones`, `Done when`.
- **Milestones** are ordered checkpoints, named `<n>. <noun phrase>` — `1. Shared foundations`, `2. Per-area polish`. A milestone is about three to eight tickets, and it is useful to people even if the work stopped there. A project with one step needs no milestones.
- **Adding to a project:** a ticket joins only when the project's `Done when` can't be met without it. A new idea on the same subject becomes a ticket of its own, or part of a later project.
- **Status:** `Backlog` until its first ticket starts, then `In Progress`.
- **Closing a project:** it is `Completed` when its `Done when` is true and every ticket in it is done, canceled or moved out. The merge of its last open ticket is the cue to check. A completed project gets no new tickets.

A ticket that doesn't advance any project's end state stays project-less; don't invent a project to hold it.

---

## Labels

Every ticket gets exactly one **Type**, at least one **Surface**, and any **Risk** flags that apply.

**Type** — what kind of work it is. Each maps to one conventional-commit type, which is what decides whether it ships a release:

| Type | Commit type | Releases? | Meaning |
|---|---|---|---|
| `bug` | `fix` | yes | Something behaves wrongly or loses data |
| `polish` | `fix` | yes | Works, but reads, looks, or feels wrong to the person using it |
| `feature` | `feat` | yes | Someone can do something they couldn't before |
| `perf` | `perf` | yes | Faster or cheaper, same behavior |
| `refactor` | `refactor` | no | Code structure changes; nobody can see a difference |
| `chore` | `chore` | no | Tooling, dependencies, seed data, housekeeping |
| `docs` | `docs` | no | Documentation only |
| `ci` | `ci` | no | Workflows and pipeline config |

`bug` and `polish` both ship as `fix:` — the label keeps them separable in Linear. A change that both restructures code and changes what users see is `polish` or `feature`, not `refactor`.

**Surface** — whose experience it changes: `member` · `leader` · `admin` (church admin) · `platform` (operator). When surfaces compete, they're prioritized in that order.

A GitHub issue opened from the form records Type and Who as text, not labels. Triage adds the Type label and the matching Surface labels (member → `member`, leader → `leader`, church admin → `admin`, operator → `platform`) before work starts.

**Risk** — `migration` (adds a file under `supabase/migrations/`; at most two open branches may add migrations at the same time, and they merge one at a time, so filter open `migration` tickets before starting one) · `tenancy` (touches an `org_id` boundary, a service-role client, or a `SECURITY DEFINER` function) · `security`.

---

## Issue template

**Title** — plain English, written as the change to make:

- Imperative, sentence case, no trailing period, under ~70 characters.
- Says what changes for the person, not how the code changes: `Keep member rows on one line on phones`, not `Fix flex-wrap in DirectoryRow`.
- Bugs name the correct behavior, so the fix reads as the title: `Delete only the chosen date of a repeating event`, not `Series delete bug`.
- No type prefix, scope, ticket id, or `[WIP]` — the Type label carries the type, and the PR adds the prefix.

The ticket is the only input an agent run reads. A workflow adds the fixed rules, such as checks and review order, and the run coordination. So the ticket holds the whole spec of what must happen, in these sections and in this order. The builder decides how to build it, from the code as it is when the work starts:

```markdown
## Problem
What's wrong or missing, from the person's side. One paragraph.

## Who
member | leader | church admin | operator — and where (route or surface).

## Proposal
The change, plainly.

## Decisions
- 2026-12-20: Each decision on its own line, with its date.

## Copy
- Every approved string, word for word: labels, buttons, help text, errors, empty states.

## Acceptance
- [ ] Observable outcomes: copy, counts, states, viewports (390 and 1280).

## Out of scope
(Optional — include only when an adjacent change is tempting.)

## Constraints
(Optional — migrations, tenancy, e2e boundary spec, DESIGN.md floors.)

## References
Related issues, PRs, files (`path:line`).

>>> Agent notes

- Current file paths to start from, and the code to reuse.
- Limits the build must respect.
- The behavior a test must prove.
- The docs pages to change.

>>>
```

- **Decisions** and **Copy** are optional. Leave a section out when it has nothing to hold.
- **Agent notes** is Linear's collapsible block: a line `>>> Agent notes`, the content, then a line `>>>`. Triage adds it in Linear. The GitHub issue form does not ask for it.

Rules:

- **Say what must happen, not how to build it.** State every behavior, edge case, string and access rule. Do not name new tables, columns, functions or triggers, and do not list tests one by one. Name an implementation choice only when it is a real limit, such as a column an installed app version already uses.
- **Edit the sections; don't append.** No `Added <date>:` addenda at the bottom — fold new information into the section it belongs to, or open a new ticket.
- A ticket in Todo has no open questions.
- A ticket does not hold run coordination: migration file names, migration order, file ownership or "wait for branch X". The workflow calculates these when a run starts.
- If a decision changes after Todo, edit the ticket. Do not put the decision only in a brief or a comment.
- No `Phase` footers or tracking tags in the body's prose.
- Acceptance items are things a reviewer can check by looking, not "code is clean".

### Writing rules (ASD-STE100)

These rules apply to ticket text. They do not apply to the Copy section, because that section holds the app's own words.

- Write one instruction in each sentence.
- Write instructions in the imperative.
- Keep instruction sentences to 20 words or fewer. Keep descriptive sentences to 25 words or fewer.
- Use the active voice. Name the person or the part that does the action.
- Use one word for one meaning. Use the terms in [`CONTEXT.md`](../../CONTEXT.md). Do not use a synonym for a term.
- Use the simple present, past or future tense.
- Put a condition before its instruction: "If X, do Y."
- Use a list for steps and for more than two conditions.
- Keep each paragraph to one topic and six sentences or fewer.
- Do not put necessary information in parentheses.

---

## Pull requests

**Title** is a conventional commit built from the ticket, because it becomes the squash-merge commit that release-please reads:

```
<type>(<scope>): <ticket title, first letter lowercased>

T42-114  Keep member rows on one line on phones   (polish)
PR       fix(directory): keep member rows on one line on phones
```

- `<type>` comes from the ticket's Type label (table above).
- `<scope>` is the area of the product the change belongs to, so the changelog groups changes the way people use the app. One scope per PR, from this list:
  - Member and leader areas: `announcements`, `calendar`, `events`, `prayer`, `messages`, `directory`, `profile`, `settings`, `groups`, `serving`, `giving`, `lessons`, `supper-club`, `church-records`, `email`.
  - Access: `auth`, `rbac` for who can do what in a group, `admin` for church admin, `security`, `moderation` for reports and blocks.
  - The phone app: `mobile`, for everything in `mobile/` and for backend work that exists only for the app, such as push notifications, phone registration and the app's sign-in token. There is no `ios` or `android` scope: the app is one codebase for both. When a change affects only one platform, name it in the description.
  - Public pages: `site` for the landing page, the docs site and link previews; `legal` for the Privacy policy, the Terms of use and the license.
  - Foundation: `ui`, `shell`, `platform`, `db`, `deps`, `contributing` for how the project works: these docs, `AGENTS.md` and the issue and PR templates.
  - `ci:` commits name the pipeline they change, such as `ci(supabase)`, `ci(e2e)`, `ci(release)`, `ci(docs)` or `ci(vercel)`.

  A new area gets a new scope, added to this list in the same PR. Outside `ci:` commits, use the listed scope for these names:

  | Not a scope | Use |
  |---|---|
  | `household`, `households` | `directory` |
  | `invites` | `groups` for group invite links, `directory` for household invites |
  | `account` | `settings` |
  | `records` | `church-records` |
  | `group` | `groups` |
  | `ios`, `android` | `mobile` |
  | `design` | `ui` |
  | `seo`, `docs-site` | `site` |
  | `license` | `legal` |
  | `agents` | `contributing` |
  | `dinner-club` (retired) | `supper-club` |
  | `members` (retired) | `directory` or `profile` |
- Breaking changes add `!` after the scope and a `BREAKING CHANGE:` footer.

**Body** starts with `Closes T42-NN`, one line per ticket. The merge moves each ticket to Done. When the ticket has a GitHub issue, add `Closes #NNN` as well. A pull request from outside the project starts with `Closes #NNN`, or `No ticket`.

**Docs** ship in the same PR: a change to anything a member, leader, church admin or operator sees, or to a setup step, updates the matching page under `docs-site/content/docs/`, using the app's own copy. A change nobody can see gets the `docs-not-needed` label instead; only the maintainer can add it, so say in the pull request that no page needs a change. The `Docs freshness` check names each page whose `sources` the change touched; [`docs-site/README.md`](../../docs-site/README.md) explains it.

**Removals** follow add → move → remove: a PR that removes or renames something an installed phone app version uses says in its Schema change section whether it raises the minimum supported app version. [`database-changes.md`](database-changes.md) has the rule and an example.

Pick the template by the ticket's Type label:

| Type | Template |
|---|---|
| `bug` | [`.github/PULL_REQUEST_TEMPLATE/bug.md`](../../.github/PULL_REQUEST_TEMPLATE/bug.md) |
| `feature` | [`.github/PULL_REQUEST_TEMPLATE/feature.md`](../../.github/PULL_REQUEST_TEMPLATE/feature.md) |
| `polish` | [`.github/PULL_REQUEST_TEMPLATE/polish.md`](../../.github/PULL_REQUEST_TEMPLATE/polish.md) |
| everything else | [`.github/pull_request_template.md`](../../.github/pull_request_template.md) |

GitHub pre-fills only the default template, and only in the web UI; a PR opened through the API or `gh pr create --body-file` gets no template at all. Agents copy the matching file's structure into the body they write. In the web UI, append `?template=bug.md` (or `feature.md`, `polish.md`) to the compare URL.

Every template ends with an optional **Schema change** block — delete it when the PR adds no migration and removes or renames nothing an installed phone app version uses. A removal with no migration, such as an API route, keeps the block for its minimum-version statement.
