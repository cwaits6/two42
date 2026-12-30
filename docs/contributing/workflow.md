# Workflow: from idea to release

How a piece of work moves from an idea to a release. It applies to tickets written by people and by agents. Ticket format, labels and PR templates are in [`issues-and-prs.md`](issues-and-prs.md); what a release does once it is merged is in [`releasing.md`](releasing.md).

---

## Statuses

Linear (team `T42`) holds every ticket. Its status says how far the ticket has come.

| Status | Means | Who moves it here |
|---|---|---|
| **Triage** | A raw idea or report. It can be one line. Nothing is decided. | Anyone: the maintainer, an agent, a run's follow-up, a GitHub issue. |
| **Backlog** | Kept, but not ready. It can still be a short idea waiting to be shaped, or it is shaped and a question is open, it isn't a priority yet, or it waits on something. | The maintainer, when sorting Triage, or whoever shapes it. |
| **Design review** | Only for tickets that add a screen or change one visibly. The ticket is complete and a mockup waits for the maintainer's approval. | Whoever made the mockup, with it linked. |
| **Todo** | Ready. It may be built and merged to `main` without asking again. | The maintainer, or the rules under "Skipping Backlog". |
| **In Progress**, **In Review**, **Done** | Set by the run and its pull request. | Automatic. |

---

## Capture, sort, shape

An idea is captured when someone has it, and shaped only when it is about to be built. A short idea stays true for months, because it says only what someone wants. The details about code are what go stale, so they are written last.

1. **Capture, any time.** A sentence or two in Triage: what is wanted, why, and anything already decided. No research and no questions.
2. **Sort, about once a week.** The maintainer goes through Triage and keeps, drops or puts off each idea. One that is kept moves to Backlog, still short, and into a project only if it fits that project's `Done when`.
3. **Shape, just before building.** Shaping writes the full ticket: decisions, copy, acceptance, and what the code needs. Shape one milestone, or about five separate tickets, at a time. Start when about half of the batch before it has merged.
4. **Check again before Todo.** A shaped ticket is checked against `main` again when it has waited more than two weeks, or when something it relies on has changed since.

Bugs, and the small fixes under "Skipping Backlog", don't wait for the weekly sort.

---

## What Todo means

A ticket moves into Todo only when every one of these holds:

1. No open questions. Every decision is written in the ticket's Decisions section, with its date, and every approved string is in its Copy section. If a decision changes later, the ticket is edited, not only a comment or a brief.
2. The Acceptance boxes are outcomes someone can check.
3. A new or changed screen has a mockup the maintainer approved.
4. It fits in one pull request, or it is split into parts (part 1, part 2).
5. Whatever blocks it is linked in Linear as **Blocked by**.
6. **It can go out in whatever release comes next.** Everything on `main` ships at the next release, so work that must not ship yet doesn't go in Todo, or it lands behind its effort's reveal switch (below).

A ticket in Todo is built in the order Linear gives: highest priority first, then the order in the list, skipping anything blocked. Up to six are built at once. Two tickets that change the same files go in one pull request or wait for each other. Two tickets with a migration may be in flight at the same time. Each builds on its own local database, and their pull requests merge one at a time. The run works out the order when it starts, so the tickets don't name migration files or the order they run in.

---

## Skipping Backlog

A ticket goes straight from Triage to Todo when it already meets every rule above and it is one of these:

- a bug in something already shipped, with a clear fix;
- a follow-up from a review or a failed check;
- CI, tooling, docs or a chore that nobody using two42 sees;
- a small copy or polish fix on an existing screen.

Anything new that a member, leader or church admin sees goes through Backlog, and through Design review if it adds or changes a screen.

---

## `main` is always releasable

Releases take everything on `main`. So every pull request that merges must be safe to release on its own.

Work that spans several pull requests (an effort, such as Messages) lands hidden:

- **One reveal switch per effort.** A switch in the code, the same for every church, that the website and the phone app both read. It is never a per-church setting.
- The effort's early parts land behind it. With the switch off, nothing of the effort shows.
- Additive migrations may ship before the switch is on.
- **The effort's last ticket reveals it.** Its Acceptance says, in so many words, that it:
  - checks the whole effort works together;
  - turns the switch on;
  - deletes the switch and every check of it, in the same pull request.

A switch never outlives its effort.

---

## Planning a release

A release is a train: whatever is on `main` when the maintainer releases goes out. Only the maintainer releases.

| Tier | What it is | Where it lives |
|---|---|---|
| **Now** | Todo and In Progress. It ships in the next release if it is done in time. | Todo |
| **Must-haves** | The few tickets the next release waits for. The maintainer doesn't release until they are Done. | Marked for the release in Linear |
| **Next** | High priority, grouped in projects. Shaped and taken to Design review next. | Backlog |
| **Later** | Kept, not committed. | Backlog with no priority |

Projects group an effort. There are no cycles: a release isn't tied to a date.

---

## Urgent work and hotfixes

**Urgent** is the hotfix lane. Use it only for:

- a security problem or a data leak;
- data lost or corrupted;
- members unable to sign in, or unable to use a core area (the directory, Home, Messages, events);
- an App Store or Google Play block on a release;
- a failed production deploy.

An Urgent ticket skips Backlog and goes straight to Todo. It is built next, as a seventh run if six are already going, and it takes the next migration slot ahead of the queue. Once it merges to `main`, the maintainer is told at once and releases early. Because `main` is always releasable, that is a normal release.

A route for releasing a single fix from a maintenance branch, without the rest of `main`, is under consideration.

**High** is next in line: it goes to the top of Todo, waits for a free run and ships in the normal release.

Anything else follows the normal path.

---

## Contributions from outside

People outside the project work in GitHub. They don't need a Linear account: a GitHub issue is copied into Linear and arrives in **Triage**. Tickets made in Linear are not copied to GitHub, so planned work isn't listed there.

**Start with an issue.** Wait for the maintainer to say on the issue that it is ready for a pull request, so nobody builds something that won't be taken. The status in Linear doesn't show on GitHub, so when an outside issue moves to Todo, the maintainer says so on the issue.

**A pull request with no issue** fails the check that every pull request closes its tickets. That is the cue to decide:

- **Wanted:** a ticket is created for it, and the pull request adds the ticket's closing line. The ticket goes to Todo, since the work is the proposal.
- **Wanted, but not this way:** the idea becomes an issue in Triage, with what would need to change, and goes through the normal path.
- **Not wanted:** the pull request is closed with a short reason and a link to this page.

A pull request that adds or changes a screen shows screenshots. The maintainer approves them there, as the design, before the code is reviewed.

Outside pull requests are reviewed like any other, and **the maintainer merges them**: the rule that lets a Todo ticket merge without asking doesn't cover work that started outside Todo. Pull requests from forks run CI without the repository's secrets, so the jobs that need them skip.

When it merges, the Linear ticket goes to Done, its issue closes, and the change appears in the next release's changelog under the contributor's commit.
