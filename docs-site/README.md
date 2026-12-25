# two42 docs site

The documentation site for two42: how to use, administer, run and develop it. It is a [Fumadocs](https://fumadocs.dev) site on Next.js, built as a static export, separate from the app in the folder above. It imports nothing from the app.

## Run it locally

Node 26, from this folder:

```bash
npm ci
npm run dev -- -p 3801
```

Pick any free port above 3800, then open `http://localhost:3801/docs`.

## Check it

```bash
npm run types:check   # TypeScript
npm run check:links   # every internal link and #heading in the content and the landing page
npm run check:sources # every page lists sources, and every glob matches a tracked file
npm run check:env     # every variable in .env.example, set or commented out, is on the Environment variables page
npm test              # unit tests for the scripts in scripts/
npm run build         # older releases' docs from the tags, then the static export to out/
npm run check:out     # after a build: every page was made, each footer shows its version, each search index holds one version
npm run check:browser # after a build: search stays in the version being read, and the d key leaves the theme alone
```

The last two read `out/` and need at least one older release in it, so run `git fetch --tags` before the build. `check:browser` opens the built site in Chromium; install it once with `npx playwright install chromium`.

CI runs all of them in `.github/workflows/docs-site.yml`.

## Keep the pages current

Every page under `content/docs/` except the `index.mdx` pages lists, in its frontmatter, the files it describes:

```yaml
sources:
  - "app/g/[groupId]/announcements/**"
  - "components/announcements/**"
  - "lib/announcements.ts"
```

- Globs are relative to the repository root. Only `*` (within one folder) and `**` (any number of folders) are special, so route folders such as `[groupId]` and `(auth)` are written as they are.
- Keep each glob as narrow as the page: the routes, components, lib modules, edge functions and setup files behind what it describes. Never list `package.json`, a lockfile or anything under `.github/`, so dependency updates pass on their own.
- When a page's facts live in only some files of a broad folder, add a `contentSources` entry instead of listing the folder. The page is flagged only when a changed file matches the glob and its diff contains the text. The Edge functions page uses this for migrations that add or change a `cron.schedule`:

  ```yaml
  contentSources:
    - glob: "supabase/migrations/*.sql"
      contains: "cron.schedule"
  ```

- `npm run check:sources` fails when a page has no list or a glob matches no tracked file, naming the page and the glob. The frontmatter schema in `lib/source.ts` type-checks the list in the build.

`npm run check:env` fails when a variable in `.env.example`, including a commented-out one, doesn't appear in code formatting on `content/docs/run/environment.mdx`, naming each one. The Docs site build job runs it.

The **Docs freshness** check (`.github/workflows/docs-freshness.yml`) runs on every pull request. It fails when a changed file matches a page's `sources` and that page did not change, and prints each page to check with the changed paths that matched it. JavaScript and TypeScript test files (`*.test.ts`, `*.test.tsx`, `*.test.mjs` and the like, `*_test.ts`, `__snapshots__/`) never count. The logic is in `scripts/docs-sources.mjs`.

When a change touches a listed file but nobody can see the difference, add the `docs-not-needed` label to the pull request. The check re-runs when the label is added or removed, and passes while it is on.

## Where things live

- `content/docs/` holds the pages as MDX, one folder per section (`use`, `administer`, `run`, `develop`). Each folder's `meta.json` sets the page order.
- `content/versions/<version>/` holds older releases' docs. It is generated and git-ignored; never edit it. The checks that read pages read `content/docs/` only; `check:out` and `check:browser` read the build.
- `public/docs/<section>/<old-slug>.html` keeps a moved page's old URL working. The site is a static export, so `redirects()` in `next.config.mjs` is not applied; when a page moves, add a stub here with a `<meta http-equiv="refresh">` and a canonical link to the new page.
- `app/global.css` maps the two42 palette from `docs/design/DESIGN.md` onto the Fumadocs theme, light and dark.
- `public/brand/` holds copies of the app's wordmark and mark SVGs (`public/brand/` in the app), and `app/icon.svg` is a copy of the app's `app/icon.svg`. Nothing keeps them in step: when the app's brand files or the palette in `docs/design/DESIGN.md` change, update these copies and `app/global.css` in the same change.

## Older releases

`npm run build` runs `scripts/build-versions.mjs` first. It takes the newest patch tag of each minor release from v0.33.0 up to, not including, the release being built (the version in the repository's `package.json`), and extracts each tag's `docs-site/content/docs` with `git archive` into `content/versions/v<major>.<minor>/`. `lib/versions.ts` reads that folder as a second Fumadocs collection with one loader per release, served at `/docs/v<major>.<minor>/...` beside the current docs at `/docs/...`.

- With no release tags, as in a shallow clone, the build logs one line and builds the current docs alone. The Docs site build job and the release workflow's docs job fetch every tag.
- `DOCS_MAX_VERSIONS` caps how many older releases are built, newest first. Unset keeps the newest 25; older releases' docs stay readable on GitHub at their tag, under `docs-site/content/docs`.
- An older page may use a component the site no longer has: it renders its children alone. A frontmatter field the current schema requires gets a default in the versions collection's schema (`lib/version-schema.mjs`).
- Nothing needs setting up on Vercel: every release is part of the one static export, and `vercel.json` redirects `/docs/latest/...` to `/docs/...`.
