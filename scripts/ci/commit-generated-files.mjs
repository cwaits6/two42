#!/usr/bin/env node
// Commits files a read-only job made on a Renovate pull request to that pull
// request's branch, as the release bot. It is the only code that runs beside
// the bot's token, and the job runs the base branch's copy, never the pull
// request's, so a change here takes effect once it is on main.
//
// It commits only the files named for its set, only to an open pull request
// Renovate opened from a branch in this repository, and only on top of the
// head the files were made from. Anything else in the folder fails the run
// before the first request. The commit goes through the git database API with
// no author, so GitHub signs it as the App, and the branch moves only while it
// still points at that head, so a branch that moved or was rewound meanwhile
// keeps what it has.
//
// Inputs, all from the environment: GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER,
// HEAD_SHA, HEAD_REF, SET (licenses | phone | library), FILES_DIR, BOT_LOGIN.
// For licenses and phone, FILES_DIR holds each file at its repository path.
// For library it holds the two build artifacts as downloaded, in the folders
// two42-mls-ios and two42-mls-android.

import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const RENOVATE = "renovate[bot]";
const MODULE = "mobile/modules/two42-mls";
const LICENSES = `${MODULE}/rust/licenses.json`;
const PHONE = ["supabase/functions/_shared/phone.ts", "deno.lock"];
const CHECKSUMS = "checksums.txt";
const LIBRARY_ARTIFACTS = {
  "two42-mls-ios": { root: "ios/Frameworks/", library: ".a", platform: "iPhone" },
  "two42-mls-android": { root: "android/src/main/jniLibs/", library: ".so", platform: "Android" },
};

const MESSAGES = {
  licenses: () => "chore(mobile): regenerate the encryption library's license list",
  phone: () => "chore(deps): move the edge functions to the web app's libphonenumber-js",
  library: (head) => `chore(mobile): commit the encryption library built from ${head.slice(0, 8)}`,
};

// The REST ref update takes no expected value, so it would undo a rewind.
const MOVE_REF = `mutation ($repository: ID!, $ref: GitRefname!, $from: GitObjectID!, $to: GitObjectID!) {
  updateRefs(input: { repositoryId: $repository, refUpdates: [{ name: $ref, beforeOid: $from, afterOid: $to, force: false }] }) {
    clientMutationId
  }
}`;

/** A file the run must not commit, or a set that is not whole. */
export class Refused extends Error {}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The id git gives these bytes as a blob. */
export function blobId(bytes) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function byBytes(a, b) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Every file under `dir` as a slash path from it. Refuses anything but folders and regular files. */
export function walk(dir, prefix = "") {
  const found = [];
  for (const name of readdirSync(dir).sort(byBytes)) {
    const full = join(dir, name);
    const stat = lstatSync(full);
    if (stat.isDirectory()) found.push(...walk(full, `${prefix}${name}/`));
    else if (stat.isFile()) found.push(`${prefix}${name}`);
    else throw new Refused(`${prefix}${name} is not a regular file`);
  }
  return found;
}

function readExact(dir, wanted) {
  const present = walk(dir);
  const extra = present.filter((p) => !wanted.includes(p));
  if (extra.length) throw new Refused(`not a file of this set: ${extra.join(", ")}`);
  const missing = wanted.filter((p) => !present.includes(p));
  if (missing.length) throw new Refused(`missing from this set: ${missing.join(", ")}`);
  return new Map(wanted.map((p) => [p, readFileSync(join(dir, p))]));
}

/**
 * The library set from the two build artifacts: every file under the two
 * library folders, and a checksums.txt written here from the bytes that are
 * committed. Each artifact's own checksums.txt also lists the other
 * platform's committed copies, so neither is used; its lines for its own
 * platform are compared with what was downloaded.
 */
function readLibrary(dir) {
  const top = readdirSync(dir).sort(byBytes);
  const strangers = top.filter((name) => !(name in LIBRARY_ARTIFACTS));
  if (strangers.length) throw new Refused(`not a file of this set: ${strangers.join(", ")}`);
  const files = new Map();
  const digests = new Map();
  for (const [artifact, { root, library, platform }] of Object.entries(LIBRARY_ARTIFACTS)) {
    if (!top.includes(artifact)) throw new Refused(`the ${platform} build's files are missing`);
    if (!lstatSync(join(dir, artifact)).isDirectory()) throw new Refused(`${artifact} is not a folder`);
    let libraries = 0;
    let listed = null;
    for (const path of walk(join(dir, artifact))) {
      const bytes = readFileSync(join(dir, artifact, path));
      if (path === CHECKSUMS) {
        listed = bytes.toString("utf8");
        continue;
      }
      if (!path.startsWith(root)) throw new Refused(`not a file of this set: ${artifact}/${path}`);
      files.set(`${MODULE}/${path}`, bytes);
      if (path.endsWith(library)) {
        libraries += 1;
        digests.set(path, sha256(bytes));
      }
    }
    if (!libraries) throw new Refused(`the ${platform} build holds no ${library} file`);
    if (listed === null) throw new Refused(`${artifact} has no ${CHECKSUMS}`);
    const own = listed.split("\n").filter((line) => line.slice(66).startsWith(root));
    const built = [...digests].filter(([path]) => path.startsWith(root)).map(([path, digest]) => `${digest}  ${path}`);
    if (own.sort(byBytes).join("\n") !== built.sort(byBytes).join("\n")) {
      throw new Refused(`${artifact}'s files do not match the hashes it was uploaded with`);
    }
  }
  const lines = [...digests.keys()].sort(byBytes).map((path) => `${digests.get(path)}  ${path}\n`);
  files.set(`${MODULE}/${CHECKSUMS}`, Buffer.from(lines.join("")));
  return files;
}

/**
 * The files of one set as repository path → bytes, and the folders the set
 * replaces whole. Throws Refused for anything that is not the set's own.
 */
export function readSet(set, dir) {
  if (set === "licenses") return { files: readExact(dir, [LICENSES]), replaces: [] };
  if (set === "phone") return { files: readExact(dir, PHONE), replaces: [] };
  if (set === "library") {
    return {
      files: readLibrary(dir),
      replaces: Object.values(LIBRARY_ARTIFACTS).map(({ root }) => `${MODULE}/${root}`),
    };
  }
  throw new Refused(`unknown set ${JSON.stringify(set)}`);
}

function client(fetchImpl, token, repository) {
  return async (method, path, body) => {
    const url = path.startsWith("/") ? `https://api.github.com${path}` : `https://api.github.com/repos/${repository}/${path}`;
    const response = await fetchImpl(url, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "commit-generated-files",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
    });
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
    return response.json();
  };
}

/** What the head holds: path → { sha, mode } for each wanted file and everything under each wanted folder. */
async function headEntries(api, rootTree, paths, folders) {
  const trees = new Map();
  const tree = async (sha, recursive) => {
    const key = `${sha}${recursive ? "?recursive=1" : ""}`;
    if (!trees.has(key)) trees.set(key, await api("GET", `git/trees/${key}`));
    return trees.get(key);
  };
  const find = async (path) => {
    let sha = rootTree;
    let entry = null;
    for (const part of path.split("/").filter(Boolean)) {
      if (entry && entry.type !== "tree") return null;
      entry = (await tree(sha, false)).tree.find((e) => e.path === part) ?? null;
      if (!entry) return null;
      sha = entry.sha;
    }
    return entry;
  };
  const found = new Map();
  for (const path of paths) {
    const entry = await find(path);
    if (entry?.type === "blob") found.set(path, { sha: entry.sha, mode: entry.mode });
  }
  for (const folder of folders) {
    const entry = await find(folder);
    if (entry?.type !== "tree") continue;
    const listing = await tree(entry.sha, true);
    if (listing.truncated) throw new Error(`the listing of ${folder} is not complete`);
    for (const e of listing.tree) {
      if (e.type === "blob") found.set(`${folder}${e.path}`, { sha: e.sha, mode: e.mode });
    }
  }
  return found;
}

/**
 * Checks the pull request, then commits the set's files on its head.
 * Returns the exit status and the lines for the run's summary.
 */
export async function run(env, fetchImpl = fetch) {
  const set = env.SET;
  const lines = [`### Bot commit: ${set}`];
  const done = (status, line) => ({ status, summary: [...lines, line].join("\n\n") });

  for (const name of ["GH_TOKEN", "GITHUB_REPOSITORY", "PR_NUMBER", "HEAD_SHA", "HEAD_REF", "SET", "FILES_DIR", "BOT_LOGIN"]) {
    if (!env[name]) return done(1, `Committed nothing: ${name} is not set.`);
  }

  let files;
  let replaces;
  try {
    ({ files, replaces } = readSet(set, env.FILES_DIR));
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return done(1, `Committed nothing: ${error.message}.`);
  }
  const paths = [...files.keys()].sort(byBytes);
  lines.push(`Checked ${paths.length} ${paths.length === 1 ? "file" : "files"} against \`${env.HEAD_SHA}\`:\n\n${paths.map((p) => `- \`${p}\``).join("\n")}`);

  const api = client(fetchImpl, env.GH_TOKEN, env.GITHUB_REPOSITORY);
  const pull = await api("GET", `pulls/${env.PR_NUMBER}`);
  if (pull.state !== "open") return done(1, "Committed nothing: the pull request is not open.");
  if (pull.user?.login !== RENOVATE) return done(1, "Committed nothing: Renovate did not open the pull request.");
  if (pull.head?.repo?.full_name !== env.GITHUB_REPOSITORY || pull.head?.ref !== env.HEAD_REF) {
    return done(1, "Committed nothing: the pull request's branch is not the branch of this repository the run started on.");
  }
  if (pull.head.sha !== env.HEAD_SHA) {
    return done(0, `Committed nothing: the head moved to \`${pull.head.sha}\` after this work started.`);
  }

  const head = await api("GET", `git/commits/${env.HEAD_SHA}`);
  const existing = await headEntries(api, head.tree.sha, paths, replaces);
  const changed = paths.filter((p) => existing.get(p)?.sha !== blobId(files.get(p)));
  const removed = [...existing.keys()].filter((p) => !files.has(p)).sort(byBytes);
  if (!changed.length && !removed.length) return done(0, "Committed nothing: the head already holds these files.");

  const entries = [];
  for (const path of changed) {
    const bytes = files.get(path);
    const blob = await api("POST", "git/blobs", { content: bytes.toString("base64"), encoding: "base64" });
    if (blob.sha !== blobId(bytes)) throw new Error(`the blob stored for ${path} is not the file that was sent`);
    entries.push({ path, mode: existing.get(path)?.mode ?? "100644", type: "blob", sha: blob.sha });
  }
  for (const path of removed) entries.push({ path, mode: "100644", type: "blob", sha: null });
  const tree = await api("POST", "git/trees", { base_tree: head.tree.sha, tree: entries });

  const login = env.BOT_LOGIN;
  const bot = await api("GET", `/users/${encodeURIComponent(login)}`);
  const message = `${MESSAGES[set](env.HEAD_SHA)}\n\nSigned-off-by: ${login} <${bot.id}+${login}@users.noreply.github.com>\n`;
  // No author or committer: GitHub then writes the App as both and signs the commit.
  const commit = await api("POST", "git/commits", { message, tree: tree.sha, parents: [env.HEAD_SHA] });

  const variables = { repository: pull.head.repo.node_id, ref: `refs/heads/${env.HEAD_REF}`, from: env.HEAD_SHA, to: commit.sha };
  const moved = await api("POST", "/graphql", { query: MOVE_REF, variables });
  // GraphQL answers 200 to a refused update. With the head where it was, the refusal is a failure.
  if (moved.errors?.length) {
    const now = await api("GET", `pulls/${env.PR_NUMBER}`);
    if (now.head?.sha === env.HEAD_SHA) throw new Error(`the branch refused the commit: ${moved.errors[0].message}`);
    return done(0, `Committed nothing: the head moved to \`${now.head?.sha}\` while this commit was made.`);
  }
  const what = [...changed.map((p) => `- \`${p}\``), ...removed.map((p) => `- \`${p}\` (deleted)`)].join("\n");
  return done(0, `Committed \`${commit.sha}\`; the checks start again on it:\n\n${what}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let result;
  try {
    result = await run(process.env);
  } catch (error) {
    result = { status: 1, summary: `### Bot commit: ${process.env.SET}\n\nCommitted nothing: ${error.message}.` };
  }
  process.stdout.write(`${result.summary}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.summary}\n`);
  process.exitCode = result.status;
}
