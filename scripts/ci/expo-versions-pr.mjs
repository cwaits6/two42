#!/usr/bin/env node
// Opens, updates or closes the weekly pull request with the versions Expo
// supports (.github/workflows/mobile-expo-versions.yml). This is the only code
// that runs beside the release bot's token, so it imports nothing but Node's
// own modules, and it trusts nothing in FILES_DIR: those files come from the
// job that ran package code. Every file is checked against `main` first.
//
// Usage: GH_TOKEN, GITHUB_REPOSITORY, BASE_SHA, FILES_DIR, BOT_LOGIN and
// BRANCH set, and RUN_ATTEMPT on a re-run; node scripts/ci/expo-versions-pr.mjs

import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const TITLE = "chore(mobile): update the phone app to the versions Expo supports";
export const CLOSE_COMMENT = "main already has these versions.";
const BEHAVIORS = "mobile/patches/behaviors.json";
const PKG = "mobile/package.json";
const LOCK = "mobile/package-lock.json";
const PATCHES = "mobile/patches";

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
const SPECIFIER = /^[~^]?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{40}$/;
// The commit id that deletes a branch.
const NO_COMMIT = "0".repeat(40);
const PATCH_FILE = /^((?:@[a-z0-9][a-z0-9._-]*\+)?[a-z0-9][a-z0-9._-]*)\+([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\.patch$/;
const LIST_KINDS = ["not-on-renovate-list", "not-pinned-by-expo"];

/** The files were refused: nothing is committed and the run fails. */
export class Refused extends Error {}

/** The id git gives a file with these bytes. */
export function blobId(bytes) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** Every file under `dir`, as paths relative to it. Refuses anything but files and folders. */
export function walk(dir, prefix = "") {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    const stat = lstatSync(join(dir, name));
    if (stat.isDirectory()) out.push(...walk(join(dir, name), rel));
    else if (stat.isFile()) out.push(rel);
    else throw new Refused(`${rel} is not a regular file.`);
  }
  return out;
}

function parsePatch(file) {
  const m = PATCH_FILE.exec(file);
  return m ? { name: m[1].replace("+", "/"), version: m[2] } : null;
}

function majorOf(specifier) {
  return Number(/(\d+)\./.exec(specifier ?? "")?.[1] ?? NaN);
}

function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Refused(`${what} is not JSON.`);
  }
}

/**
 * Checks the handed-over files against `main` and works out the change.
 * `base` is `{ pkgText, pkgSha, lockText, lockSha, patches: [{ name, sha }] }` as read
 * from BASE_SHA. Throws `Refused` for anything this job may not commit.
 */
export function validate({ filesDir, base, baseSha }) {
  const files = walk(filesDir);
  for (const file of files) {
    const ok =
      file === PKG ||
      file === LOCK ||
      file === "report.json" ||
      (file.startsWith(`${PATCHES}/`) && PATCH_FILE.test(file.slice(PATCHES.length + 1)));
    if (!ok) throw new Refused(`The run changed a file this job does not commit: ${file}`);
  }
  for (const needed of [PKG, LOCK, "report.json"]) {
    if (!files.includes(needed)) throw new Refused(`${needed} is missing.`);
  }
  const pkgBytes = readFileSync(join(filesDir, PKG));
  const lockBytes = readFileSync(join(filesDir, LOCK));
  const pkg = parseJson(pkgBytes.toString("utf8"), PKG);
  const basePkg = parseJson(base.pkgText, `${PKG} on main`);
  const lock = parseJson(lockBytes.toString("utf8"), LOCK);
  const baseLock = parseJson(base.lockText, `${LOCK} on main`);

  if (JSON.stringify(Object.keys(pkg)) !== JSON.stringify(Object.keys(basePkg))) {
    throw new Refused(`${PKG} has a key added, removed or moved.`);
  }
  const moved = [];
  for (const key of Object.keys(basePkg)) {
    if (key !== "dependencies" && key !== "devDependencies") {
      if (JSON.stringify(pkg[key]) !== JSON.stringify(basePkg[key])) {
        throw new Refused(`${PKG} changed outside its dependency versions: ${key}`);
      }
      continue;
    }
    const names = Object.keys(basePkg[key]).sort();
    if (JSON.stringify(Object.keys(pkg[key] ?? {}).sort()) !== JSON.stringify(names)) {
      throw new Refused(`${PKG} has a package added or removed in ${key}.`);
    }
    for (const name of names) {
      const from = basePkg[key][name];
      const to = pkg[key][name];
      if (from === to) continue;
      if (!NAME.test(name) || typeof to !== "string" || !SPECIFIER.test(to)) {
        throw new Refused(`${PKG} has a version this job does not commit for ${name}.`);
      }
      moved.push({ name, from, to });
    }
  }
  moved.sort((a, b) => a.name.localeCompare(b.name));
  const sdk = majorOf(pkg.dependencies?.expo);
  if (!Number.isInteger(sdk) || sdk !== majorOf(basePkg.dependencies?.expo)) {
    throw new Refused("The Expo SDK is not the one main uses.");
  }

  if (!lock.packages || typeof lock.packages !== "object") {
    throw new Refused(`${LOCK} has no package list.`);
  }
  if (majorOf(lock.packages["node_modules/expo"]?.version) !== sdk) {
    throw new Refused("The Expo SDK in the lock file is not the one main uses.");
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (entry?.resolved === undefined) continue;
    const fromRegistry =
      typeof entry.resolved === "string" &&
      entry.resolved.startsWith("https://registry.npmjs.org/") &&
      typeof entry.integrity === "string" &&
      entry.integrity.length > 0;
    if (!fromRegistry) throw new Refused(`${LOCK} has a package from outside the npm registry: ${path}`);
  }

  const basePatches = base.patches.filter((p) => PATCH_FILE.test(p.name));
  const patched = new Set(basePatches.map((p) => parsePatch(p.name).name));
  const now = files
    .filter((f) => f.startsWith(`${PATCHES}/`))
    .map((f) => f.slice(PATCHES.length + 1))
    .map((name) => ({ name, sha: blobId(readFileSync(join(filesDir, PATCHES, name))) }));
  if (now.length !== basePatches.length) throw new Refused("A patch was added or removed.");
  const carried = [];
  for (const patch of now) {
    const same = basePatches.find((p) => p.name === patch.name);
    if (same) {
      if (same.sha !== patch.sha) throw new Refused(`The content of ${patch.name} changed.`);
      continue;
    }
    const { name, version } = parsePatch(patch.name);
    const old = basePatches.find(
      (p) => p.sha === patch.sha && parsePatch(p.name).name === name && !now.some((n) => n.name === p.name),
    );
    if (!old) throw new Refused(`${patch.name} is not a patch on main under a new version's name.`);
    if (lock.packages[`node_modules/${name}`]?.version !== version) {
      throw new Refused(`${patch.name} is not named for the version the lock file installs.`);
    }
    // The patch file can be named for an older version than main installs.
    const from = baseLock.packages?.[`node_modules/${name}`]?.version;
    if (typeof from !== "string" || !VERSION.test(from)) {
      throw new Refused(`${LOCK} on main has no version for ${name}.`);
    }
    carried.push({
      name,
      from,
      to: version,
      oldFile: old.name,
      file: patch.name,
      sha: patch.sha,
    });
  }

  const report = parseJson(readFileSync(join(filesDir, "report.json"), "utf8"), "report.json");
  if (report?.baseSha !== baseSha || report.sdk !== sdk) {
    throw new Refused("report.json is for another commit or SDK.");
  }
  const held = [];
  if (
    !Array.isArray(report.held) ||
    !Array.isArray(report.listProblems) ||
    !Array.isArray(report.plugins)
  ) {
    throw new Refused("report.json is not in the expected shape.");
  }
  for (const h of report.held) {
    const ok =
      typeof h?.name === "string" &&
      NAME.test(h.name) &&
      patched.has(h.name) &&
      VERSION.test(h.from ?? "") &&
      VERSION.test(h.to ?? "") &&
      h.reason === "patch-does-not-apply" &&
      !moved.some((m) => m.name === h.name) &&
      !carried.some((c) => c.name === h.name);
    if (!ok) throw new Refused("report.json names a held-back package this job does not accept.");
    held.push({ name: h.name, from: h.from, to: h.to });
  }
  const listProblems = [];
  for (const p of report.listProblems) {
    if (typeof p?.name !== "string" || !NAME.test(p.name) || !LIST_KINDS.includes(p.kind)) {
      throw new Refused("report.json names a list difference this job does not accept.");
    }
    listProblems.push({ kind: p.kind, name: p.name });
  }
  const plugins = [];
  for (const name of report.plugins) {
    if (typeof name !== "string" || !NAME.test(name)) {
      throw new Refused("report.json names a config plugin this job does not accept.");
    }
    if (!plugins.includes(name)) plugins.push(name);
  }
  plugins.sort();

  const pkgChanged = blobId(pkgBytes) !== base.pkgSha;
  const lockChanged = blobId(lockBytes) !== base.lockSha;
  return {
    sdk,
    moved,
    carried,
    held,
    listProblems,
    plugins,
    pkgBytes: pkgChanged ? pkgBytes : null,
    lockBytes: lockChanged ? lockBytes : null,
    effective: pkgChanged || lockChanged || carried.length > 0,
  };
}

function listProblemLine({ kind, name }) {
  return kind === "not-on-renovate-list"
    ? `\`${name}\`: Expo pins it, and Renovate can still move it by a major or minor version.`
    : `\`${name}\`: it is on Renovate's list, and Expo does not pin it.`;
}

/** The pull request's body. `behaviors` maps a patched package to what its patch does. */
export function buildBody({ baseSha, change, behaviors }) {
  const { sdk, moved, carried, held, listProblems, plugins } = change;
  const lines = [
    "No ticket",
    "",
    "## Change",
    "",
    `Expo's update tool (\`npx expo install --fix\`) on \`main\` at \`${baseSha}\`, Expo SDK ${sdk}.`,
    "",
  ];
  if (moved.length) {
    lines.push("| Package | Old version | New version |", "| --- | --- | --- |");
    for (const m of moved) lines.push(`| \`${m.name}\` | \`${m.from}\` | \`${m.to}\` |`);
  } else {
    lines.push("No version in the package list moved; the lock file did.");
  }
  if (plugins.length) {
    lines.push(
      "",
      `Expo's update tool offered to add these config plugins to \`mobile/app.config.ts\`: ${plugins.map((n) => `\`${n}\``).join(", ")}. This pull request does not change that file.`,
    );
  }
  if (carried.length || held.length) {
    lines.push("", "## Patched packages", "");
    for (const c of carried) {
      const behavior = behaviors[c.name];
      lines.push(
        behavior
          ? `- \`${c.name}\` moved from ${c.from} to ${c.to}. Its patch applies to the new version without change and is now \`${PATCHES}/${c.file}\`. Check on the iPhone: ${behavior}.`
          : `- \`${c.name}\` moved from ${c.from} to ${c.to} and has a patch, now \`${PATCHES}/${c.file}\`, but no patched behavior is written down for it in \`${BEHAVIORS}\`.`,
      );
    }
    for (const h of held) {
      const behavior = behaviors[h.name];
      lines.push(
        `- \`${h.name}\` is held back at ${h.from}: its patch does not apply to ${h.to}. ` +
          (behavior
            ? `Check on the iPhone: ${behavior}.`
            : `No patched behavior is written down for it in \`${BEHAVIORS}\`.`),
      );
    }
  }
  if (listProblems.length) {
    lines.push("", "## Renovate's list", "");
    lines.push("Renovate's list of the phone app packages it leaves to Expo differs from Expo's list:", "");
    for (const p of listProblems) lines.push(`- ${listProblemLine(p)}`);
    lines.push("", "Correct the phone app rules in `renovate.json5` by hand. The run fails until the lists agree.");
  }
  lines.push(
    "",
    "## Before the merge",
    "",
    "Run the local iPhone check and merge only when it passes: in `mobile/`, `npm run ios:check -- all`.",
    "Nothing merges this pull request by itself.",
  );
  return `${lines.join("\n")}\n`;
}

function client(env, fetchImpl) {
  const root = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}`;
  return async function api(method, path, body, { raw = false, missing = false, top = false } = {}) {
    const response = await fetchImpl(top ? `https://api.github.com${path}` : `${root}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env.GH_TOKEN}`,
        accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "expo-versions-pr",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}`);
    if (response.status === 204) return null;
    return raw ? response.text() : response.json();
  };
}

/**
 * The whole job. Returns `{ status, summary }`: the exit status and the lines
 * for the run summary.
 */
export async function run(env, fetchImpl = fetch) {
  for (const name of ["GH_TOKEN", "GITHUB_REPOSITORY", "BASE_SHA", "FILES_DIR", "BOT_LOGIN", "BRANCH"]) {
    if (!env[name]) throw new Refused(`${name} is not set.`);
  }
  const { BASE_SHA: baseSha, BRANCH: branch, BOT_LOGIN: bot } = env;
  if (!SHA.test(baseSha)) throw new Refused("BASE_SHA is not a commit id.");
  const api = client(env, fetchImpl);
  const owner = env.GITHUB_REPOSITORY.split("/")[0];
  const ref = `heads/${branch}`;

  // A re-run keeps the first attempt's commit and files. Once main has moved
  // they are stale: a corrected renovate.json5 is not in them, and a merged
  // pull request's versions would be offered again.
  if (Number(env.RUN_ATTEMPT) > 1) {
    const main = (await api("GET", "/git/ref/heads/main"))?.object?.sha;
    if (main !== baseSha) {
      return {
        status: 1,
        summary: [
          `\`main\` has moved since this run started at \`${baseSha}\`, and a re-run still works from that commit. Nothing was committed. Start a new run instead: Actions, "Phone app versions Expo supports", Run workflow.`,
        ],
      };
    }
  }

  const mobileDir = await api("GET", `/contents/mobile?ref=${baseSha}`);
  const shaOf = (name) => mobileDir.find((e) => e.name === name && e.type === "file")?.sha;
  const patchDir = (await api("GET", `/contents/${PATCHES}?ref=${baseSha}`, null, { missing: true })) ?? [];
  const base = {
    pkgText: await api("GET", `/contents/${PKG}?ref=${baseSha}`, null, { raw: true }),
    pkgSha: shaOf("package.json"),
    lockText: await api("GET", `/contents/${LOCK}?ref=${baseSha}`, null, { raw: true }),
    lockSha: shaOf("package-lock.json"),
    patches: patchDir.filter((e) => e.type === "file").map((e) => ({ name: e.name, sha: e.sha })),
  };
  const change = validate({ filesDir: env.FILES_DIR, base, baseSha });

  const behaviorsText = await api("GET", `/contents/${BEHAVIORS}?ref=${baseSha}`, null, {
    raw: true,
    missing: true,
  });
  const behaviors = {};
  for (const [name, text] of Object.entries(behaviorsText ? JSON.parse(behaviorsText) : {})) {
    if (typeof text === "string" && text.trim()) behaviors[name] = text.replace(/\s+/g, " ").trim();
  }

  const summary = [];
  const failures = [];
  for (const c of change.carried) {
    if (!behaviors[c.name]) {
      failures.push(`\`${c.name}\` moved and has a patch, but no patched behavior is written down for it in \`${BEHAVIORS}\`.`);
    }
  }
  for (const p of change.listProblems) failures.push(listProblemLine(p));
  const finish = () => {
    if (failures.length) summary.push("", "The run fails for:", ...failures.map((f) => `- ${f}`));
    return { status: failures.length ? 1 : 0, summary };
  };

  const pulls = await api(
    "GET",
    `/pulls?state=open&base=main&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=100`,
  );
  const onBranch = pulls.filter((p) => p.head?.repo?.full_name === env.GITHUB_REPOSITORY);
  const pull = onBranch.find((p) => p.user?.login === bot) ?? null;
  const head = (await api("GET", `/git/ref/${ref}`, null, { missing: true }))?.object?.sha ?? null;
  const theirs = onBranch.some((p) => p.user?.login !== bot);
  let person = theirs;
  if (head && !person) {
    const compare = await api("GET", `/compare/${baseSha}...${head}?per_page=100`);
    // An amended or rebased bot commit keeps the bot as author, so the
    // committer and GitHub's signature count too. This job only ever leaves
    // one commit on the branch.
    const own = (c) =>
      c.author?.login === bot &&
      [bot, "web-flow"].includes(c.committer?.login) &&
      c.commit?.verification?.verified === true;
    person =
      compare.ahead_by !== compare.commits.length ||
      compare.commits.length > 1 ||
      !compare.commits.every(own);
  }
  const headUnchanged = async () =>
    ((await api("GET", `/git/ref/${ref}`, null, { missing: true }))?.object?.sha ?? null) === head;
  // Moves or deletes the branch only while it is still at `head`. The REST ref
  // endpoints take no expected commit, so a person's push could be overwritten.
  // Returns false when the branch changed.
  const writeHead = async (sha) => {
    const { node_id: repositoryId } = await api("GET", "");
    const response = await api(
      "POST",
      "/graphql",
      {
        query: "mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }",
        variables: {
          input: {
            repositoryId,
            refUpdates: [{ name: `refs/${ref}`, beforeOid: head, afterOid: sha, force: true }],
          },
        },
      },
      { top: true },
    );
    if (!response.errors) return true;
    if (!(await headUnchanged())) return false;
    throw new Error(`GitHub refused to write ${branch}.`);
  };
  const heldLines = change.held.map(
    (h) => `- \`${h.name}\` is held back at ${h.from}: its patch does not apply to ${h.to}.`,
  );

  if (!change.effective) {
    if (pull && person) {
      summary.push(
        `\`main\` already has these versions. Pull request #${pull.number} stays open, because a person pushed a commit to \`${branch}\`.`,
      );
    } else if (pull) {
      if (!(await headUnchanged())) {
        summary.push(`\`${branch}\` changed during the run, so this run left it alone.`);
        return { status: 1, summary };
      }
      await api("POST", `/issues/${pull.number}/comments`, { body: CLOSE_COMMENT });
      await api("PATCH", `/pulls/${pull.number}`, { state: "closed" });
      const deleted = head === null || (await writeHead(NO_COMMIT));
      summary.push(`\`main\` already has these versions. Closed pull request #${pull.number}.`);
      if (!deleted) summary.push(`\`${branch}\` changed during the run, so it was not deleted.`);
    } else if (change.held.length) {
      summary.push("No pull request: the only packages Expo's update tool would move are held back.");
    } else {
      summary.push("No pull request: the phone app already has the versions Expo supports.");
    }
    summary.push(...heldLines);
    return finish();
  }

  if (person) {
    summary.push(
      `Expo's update tool changed something, but a person pushed a commit to \`${branch}\`, so this run left the branch${pull ? ` and pull request #${pull.number}` : ""} alone.`,
    );
    // With no pull request open, nobody would see that the branch stops new ones.
    if (!pull && !theirs) {
      failures.push(
        `\`${branch}\` has a person's commit and no open pull request, so no pull request can open. Delete the branch, or open a pull request from it.`,
      );
    }
    return finish();
  }

  const tree = [];
  for (const [path, bytes] of [
    [PKG, change.pkgBytes],
    [LOCK, change.lockBytes],
  ]) {
    if (!bytes) continue;
    const blob = await api("POST", "/git/blobs", {
      content: bytes.toString("base64"),
      encoding: "base64",
    });
    tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  for (const c of change.carried) {
    tree.push({ path: `${PATCHES}/${c.file}`, mode: "100644", type: "blob", sha: c.sha });
    tree.push({ path: `${PATCHES}/${c.oldFile}`, mode: "100644", type: "blob", sha: null });
  }
  const baseCommit = await api("GET", `/git/commits/${baseSha}`);
  const newTree = await api("POST", "/git/trees", { base_tree: baseCommit.tree.sha, tree });
  const headCommit = head ? await api("GET", `/git/commits/${head}`) : null;
  const upToDate =
    headCommit?.tree?.sha === newTree.sha &&
    headCommit.parents.length === 1 &&
    headCommit.parents[0].sha === baseSha;
  if (!upToDate) {
    const user = await api("GET", `/users/${encodeURIComponent(bot)}`, null, { top: true });
    const commit = await api("POST", "/git/commits", {
      message: `${TITLE}\n\nSigned-off-by: ${bot} <${user.id}+${bot}@users.noreply.github.com>`,
      tree: newTree.sha,
      parents: [baseSha],
    });
    // Creating fails by itself when the branch has appeared since it was read.
    if (!head) await api("POST", "/git/refs", { ref: `refs/${ref}`, sha: commit.sha });
    else if (!(await writeHead(commit.sha))) {
      summary.push(`\`${branch}\` changed during the run, so this run left it alone.`);
      return { status: 1, summary };
    }
  }

  const body = buildBody({ baseSha, change, behaviors });
  if (pull) {
    await api("PATCH", `/pulls/${pull.number}`, { title: TITLE, body });
    summary.push(`Updated pull request #${pull.number} from \`main\` at \`${baseSha}\`.`);
  } else {
    const opened = await api("POST", "/pulls", { title: TITLE, head: branch, base: "main", body });
    summary.push(`Opened pull request #${opened.number}.`);
  }
  summary.push(...change.moved.map((m) => `- \`${m.name}\`: \`${m.from}\` to \`${m.to}\``), ...heldLines);
  return finish();
}

async function main() {
  const say = (lines) => {
    const text = `${lines.join("\n")}\n`;
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  };
  try {
    const { status, summary } = await run(process.env);
    say(["## The pull request", "", ...summary]);
    return status;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    say(["## The pull request", "", `Nothing was committed: ${error.message}`]);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main());
}
