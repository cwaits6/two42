import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blobId, run } from "./commit-generated-files.mjs";

const REPO = "cwaits6/two42";
const HEAD = "a".repeat(40);
const MODULE = "mobile/modules/two42-mls";
const LICENSES = `${MODULE}/rust/licenses.json`;
const FRAMEWORK = "ios/Frameworks/Two42MlsCore.xcframework";
const WRITE_CHECKSUMS = fileURLToPath(new URL(`../../${MODULE}/write-checksums.sh`, import.meta.url));

let dir;

function put(path, content) {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** The two build artifacts as downloaded. Each lists the other platform's committed copies too. */
function putLibrary({ ios = true, android = true } = {}) {
  const lines = (iosBytes, androidBytes) =>
    [
      `${sha256(androidBytes)}  android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so`,
      `${sha256(iosBytes)}  ${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`,
      "",
    ].join("\n");
  if (ios) {
    put(`two42-mls-ios/${FRAMEWORK}/Info.plist`, "<plist/>");
    put(`two42-mls-ios/${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`, "new ios");
    put("two42-mls-ios/checksums.txt", lines("new ios", "old android"));
  }
  if (android) {
    put("two42-mls-android/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so", "new android");
    put("two42-mls-android/checksums.txt", lines("old ios", "new android"));
  }
}

/**
 * A stand-in for the GitHub API over one repository whose head holds `head`,
 * a map of path → text. Records every request and every write.
 */
function fakeApi({ head = {}, pull = {}, moveRefTo = null, refuseRef = false, storeBlobAs = null, truncated = false } = {}) {
  const state = {
    calls: [],
    writes: [],
    ref: HEAD,
    pull: {
      state: "open",
      user: { login: "renovate[bot]" },
      head: { sha: HEAD, ref: "renovate/thing", repo: { full_name: REPO, node_id: "R_repo" } },
      ...pull,
    },
  };
  const trees = new Map();
  const store = (entries) => {
    const sha = `tree${trees.size}`;
    trees.set(sha, entries);
    return sha;
  };
  const build = (paths) => {
    const here = [];
    const folders = new Map();
    for (const [path, text] of paths) {
      const slash = path.indexOf("/");
      if (slash === -1) here.push({ path, type: "blob", mode: "100644", sha: blobId(Buffer.from(text)) });
      else {
        const name = path.slice(0, slash);
        if (!folders.has(name)) folders.set(name, []);
        folders.get(name).push([path.slice(slash + 1), text]);
      }
    }
    for (const [name, inside] of folders) here.push({ path: name, type: "tree", mode: "040000", sha: build(inside) });
    return store(here);
  };
  const root = build(Object.entries(head));
  const flatten = (sha, prefix = "") =>
    trees.get(sha).flatMap((e) => (e.type === "tree" ? flatten(e.sha, `${prefix}${e.path}/`) : [{ ...e, path: `${prefix}${e.path}` }]));

  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetchImpl = async (url, init) => {
    const path = url.replace("https://api.github.com", "").replace(`/repos/${REPO}/`, "");
    const body = init.body ? JSON.parse(init.body.toString()) : undefined;
    state.calls.push(`${init.method} ${path}`);
    if (init.method !== "GET") state.writes.push({ path, body });
    if (init.method === "GET" && path === "pulls/7") return json(200, state.pull);
    if (init.method === "GET" && path === `git/commits/${HEAD}`) return json(200, { tree: { sha: root } });
    if (init.method === "GET" && path.startsWith("git/trees/")) {
      const [sha, recursive] = path.slice("git/trees/".length).split("?");
      return json(200, { tree: recursive ? flatten(sha) : trees.get(sha), truncated: Boolean(recursive) && truncated });
    }
    if (init.method === "GET" && path === "/users/release-bot%5Bbot%5D") return json(200, { id: 4242 });
    if (init.method === "POST" && path === "git/blobs") {
      return json(201, { sha: storeBlobAs ?? blobId(Buffer.from(body.content, "base64")) });
    }
    if (init.method === "POST" && path === "git/trees") return json(201, { sha: "newtree" });
    if (init.method === "POST" && path === "git/commits") return json(201, { sha: "b".repeat(40) });
    if (init.method === "POST" && path === "/graphql") {
      if (moveRefTo) {
        state.ref = moveRefTo;
        state.pull = { ...state.pull, head: { ...state.pull.head, sha: moveRefTo } };
      }
      const { ref, from, to } = body.variables;
      if (refuseRef || ref !== "refs/heads/renovate/thing" || from !== state.ref) {
        return json(200, { errors: [{ message: "Reference update failed" }] });
      }
      state.ref = to;
      return json(200, { data: { updateRefs: { clientMutationId: null } } });
    }
    return json(404, {});
  };
  return { state, fetchImpl };
}

const env = (set) => ({
  GH_TOKEN: "token",
  GITHUB_REPOSITORY: REPO,
  PR_NUMBER: "7",
  HEAD_SHA: HEAD,
  HEAD_REF: "renovate/thing",
  SET: set,
  FILES_DIR: dir,
  BOT_LOGIN: "release-bot[bot]",
});

const written = (state, path) => state.writes.filter((w) => w.path === path).map((w) => w.body);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "commit-generated-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("what the bot commits", () => {
  it("commits the license list as one signed-off commit on the head, without force", async () => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" } });
    const result = await run(env("licenses"), fetchImpl);

    expect(result.status).toBe(0);
    expect(state.ref).toBe("b".repeat(40));
    expect(written(state, "git/trees")).toEqual([
      { base_tree: "tree4", tree: [{ path: LICENSES, mode: "100644", type: "blob", sha: blobId(Buffer.from("new")) }] },
    ]);
    const [commit] = written(state, "git/commits");
    expect(commit.parents).toEqual([HEAD]);
    expect(commit.tree).toBe("newtree");
    // GitHub signs a commit as the App only when it writes the author itself.
    expect(commit).not.toHaveProperty("author");
    expect(commit).not.toHaveProperty("committer");
    expect(commit.message.endsWith("\n\nSigned-off-by: release-bot[bot] <4242+release-bot[bot]@users.noreply.github.com>\n")).toBe(true);
    const [move] = written(state, "/graphql");
    expect(move.variables).toEqual({ repository: "R_repo", ref: "refs/heads/renovate/thing", from: HEAD, to: "b".repeat(40) });
    expect(move.query).toContain("beforeOid: $from, afterOid: $to, force: false");
    expect(result.summary).toContain(`Committed \`${"b".repeat(40)}\``);
    expect(result.summary).toContain(`- \`${LICENSES}\``);
  });

  it("commits the two phone number files together", async () => {
    put("supabase/functions/_shared/phone.ts", "new import");
    put("deno.lock", "new lock");
    const { state, fetchImpl } = fakeApi({
      head: { "supabase/functions/_shared/phone.ts": "old import", "deno.lock": "old lock" },
    });
    expect((await run(env("phone"), fetchImpl)).status).toBe(0);
    expect(written(state, "git/commits")).toHaveLength(1);
    expect(written(state, "git/trees")[0].tree.map((e) => e.path)).toEqual([
      "deno.lock",
      "supabase/functions/_shared/phone.ts",
    ]);
  });

  it("commits both platforms' libraries and their hashes in one commit, and deletes what the build no longer makes", async () => {
    putLibrary();
    const { state, fetchImpl } = fakeApi({
      head: {
        [`${MODULE}/checksums.txt`]: "old",
        [`${MODULE}/${FRAMEWORK}/Info.plist`]: "<plist/>",
        [`${MODULE}/${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`]: "old ios",
        [`${MODULE}/${FRAMEWORK}/ios-x86/libtwo42_mls_core.a`]: "gone",
        [`${MODULE}/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so`]: "old android",
        [`${MODULE}/rust/Cargo.lock`]: "lock",
      },
    });
    const result = await run(env("library"), fetchImpl);

    expect(result.status).toBe(0);
    expect(written(state, "git/commits")).toHaveLength(1);
    const [{ tree }] = written(state, "git/trees");
    expect(tree.map((e) => [e.path, e.sha === null])).toEqual([
      [`${MODULE}/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so`, false],
      [`${MODULE}/checksums.txt`, false],
      [`${MODULE}/${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`, false],
      [`${MODULE}/${FRAMEWORK}/ios-x86/libtwo42_mls_core.a`, true],
    ]);
    // The hashes are of the bytes committed, not either artifact's own list.
    const checksums = [
      `${sha256("new android")}  android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so`,
      `${sha256("new ios")}  ${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`,
      "",
    ].join("\n");
    expect(tree[1].sha).toBe(blobId(Buffer.from(checksums)));
    expect(result.summary).toContain("(deleted)");
  });

  it("writes the hashes exactly as write-checksums.sh does for the same files", async () => {
    putLibrary();
    put(`two42-mls-ios/${FRAMEWORK}/ios-arm64_x86_64-simulator/libtwo42_mls_core.a`, "sim");
    put("two42-mls-android/android/src/main/jniLibs/x86_64/libtwo42_mls_core.so", "x86");
    const extra = (name, a, b) =>
      put(`${name}/checksums.txt`, readFileSync(join(dir, name, "checksums.txt"), "utf8") + `${sha256(a)}  ${b}\n`);
    extra("two42-mls-ios", "sim", `${FRAMEWORK}/ios-arm64_x86_64-simulator/libtwo42_mls_core.a`);
    extra("two42-mls-android", "x86", "android/src/main/jniLibs/x86_64/libtwo42_mls_core.so");

    const copy = mkdtempSync(join(tmpdir(), "module-"));
    try {
      cpSync(WRITE_CHECKSUMS, join(copy, "write-checksums.sh"));
      cpSync(join(dir, "two42-mls-ios", "ios"), join(copy, "ios"), { recursive: true });
      cpSync(join(dir, "two42-mls-android", "android"), join(copy, "android"), { recursive: true });
      expect(spawnSync("bash", [join(copy, "write-checksums.sh")]).status).toBe(0);
      const expected = readFileSync(join(copy, "checksums.txt"));

      const { state, fetchImpl } = fakeApi();
      expect((await run(env("library"), fetchImpl)).status).toBe(0);
      const entry = written(state, "git/trees")[0].tree.find((e) => e.path === `${MODULE}/checksums.txt`);
      expect(entry.sha).toBe(blobId(expected));
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it("keeps a file's mode, so a library stays executable", async () => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" } });
    const original = fetchImpl;
    const withMode = async (url, init) => {
      const response = await original(url, init);
      const body = await response.json();
      if (!Array.isArray(body.tree)) return { ...response, json: async () => body };
      const tree = body.tree.map((e) => (e.type === "blob" ? { ...e, mode: "100755" } : e));
      return { ...response, json: async () => ({ ...body, tree }) };
    };
    await run(env("licenses"), withMode);
    expect(written(state, "git/trees")[0].tree[0].mode).toBe("100755");
  });
});

describe("when the bot commits nothing", () => {
  it("makes no write when the head already holds the files", async () => {
    put(LICENSES, "same");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "same" } });
    const result = await run(env("licenses"), fetchImpl);
    expect(result.status).toBe(0);
    expect(state.writes).toEqual([]);
    expect(result.summary).toContain("Committed nothing: the head already holds these files.");
  });

  it("commits nothing from a head the pull request has left", async () => {
    put(LICENSES, "new");
    const moved = "c".repeat(40);
    const { state, fetchImpl } = fakeApi({
      head: { [LICENSES]: "old" },
      pull: { head: { sha: moved, ref: "renovate/thing", repo: { full_name: REPO } } },
    });
    const result = await run(env("licenses"), fetchImpl);
    expect(result.status).toBe(0);
    expect(state.writes).toEqual([]);
    expect(result.summary).toContain(`Committed nothing: the head moved to \`${moved}\` after this work started.`);
  });

  it.each([
    ["moves", "c".repeat(40)],
    ["is rewound", "e".repeat(40)],
  ])("leaves the branch alone when the head %s while the commit is made", async (_what, moved) => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" }, moveRefTo: moved });
    const result = await run(env("licenses"), fetchImpl);
    expect(result.status).toBe(0);
    expect(state.ref).toBe(moved);
    expect(result.summary).toContain(`Committed nothing: the head moved to \`${moved}\` while this commit was made.`);
  });

  it.each([
    ["a pull request from a fork", { head: { sha: HEAD, ref: "renovate/thing", repo: { full_name: "someone/two42" } } }],
    ["a pull request Renovate did not open", { user: { login: "someone" } }],
    ["a closed pull request", { state: "closed" }],
    ["another branch", { head: { sha: HEAD, ref: "renovate/other", repo: { full_name: REPO } } }],
  ])("fails on %s without a write", async (_name, pull) => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" }, pull });
    const result = await run(env("licenses"), fetchImpl);
    expect(result.status).toBe(1);
    expect(state.writes).toEqual([]);
    expect(result.summary).toContain("Committed nothing:");
  });
});

describe("when the commit cannot be trusted", () => {
  it("fails when the branch refuses the commit and the head has not moved", async () => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" }, refuseRef: true });
    await expect(run(env("licenses"), fetchImpl)).rejects.toThrow("the branch refused the commit: Reference update failed");
    expect(state.ref).toBe(HEAD);
  });

  it("fails, and leaves the branch alone, when the stored file is not the one sent", async () => {
    put(LICENSES, "new");
    const { state, fetchImpl } = fakeApi({ head: { [LICENSES]: "old" }, storeBlobAs: "d".repeat(40) });
    await expect(run(env("licenses"), fetchImpl)).rejects.toThrow(`the blob stored for ${LICENSES} is not the file that was sent`);
    expect(state.ref).toBe(HEAD);
    expect(state.calls.filter((call) => call === "POST /graphql" || call === "POST git/commits")).toEqual([]);
  });

  it("fails without a write when a library folder's listing is cut short, since a deletion could be missed", async () => {
    putLibrary();
    const { state, fetchImpl } = fakeApi({
      head: { [`${MODULE}/${FRAMEWORK}/ios-x86/libtwo42_mls_core.a`]: "gone" },
      truncated: true,
    });
    await expect(run(env("library"), fetchImpl)).rejects.toThrow(`the listing of ${MODULE}/ios/Frameworks/ is not complete`);
    expect(state.writes).toEqual([]);
  });
});

describe("run as a command", () => {
  const SCRIPT = fileURLToPath(new URL("./commit-generated-files.mjs", import.meta.url));
  const command = (extra) => {
    const summary = join(dir, "..", `summary-${process.pid}-${Date.now()}`);
    try {
      const result = spawnSync(process.execPath, [SCRIPT], {
        env: { PATH: process.env.PATH, ...env("licenses"), GITHUB_STEP_SUMMARY: summary, ...extra },
        encoding: "utf8",
      });
      return { ...result, summary: readFileSync(summary, "utf8") };
    } finally {
      rmSync(summary, { force: true });
    }
  };

  it("fails the run and writes the summary when a file is refused", () => {
    put(LICENSES, "new");
    put(".github/workflows/test.yml", "on: push");
    const result = command({});
    expect(result.status).toBe(1);
    expect(result.summary).toContain("### Bot commit: licenses");
    expect(result.summary).toContain("Committed nothing: not a file of this set: .github/workflows/test.yml.");
    expect(result.stdout).toContain("Committed nothing:");
  });

  it("fails the run and writes the summary when the work throws", () => {
    // FILES_DIR is not a folder, which is an error of the run and not a refused file.
    const result = command({ FILES_DIR: join(dir, "no-such-folder") });
    expect(result.status).toBe(1);
    expect(result.summary).toContain("### Bot commit: licenses");
    expect(result.summary).toContain("Committed nothing:");
  });
});

describe("files the bot refuses", () => {
  async function refused(set) {
    const { state, fetchImpl } = fakeApi();
    const result = await run(env(set), fetchImpl);
    expect(result.status).toBe(1);
    expect(state.calls).toEqual([]);
    return result.summary;
  }

  it("refuses a file beside the set's own", async () => {
    put(LICENSES, "new");
    put(".github/workflows/test.yml", "on: push");
    expect(await refused("licenses")).toContain("Committed nothing: not a file of this set: .github/workflows/test.yml.");
  });

  it("refuses a file of another set", async () => {
    put(LICENSES, "new");
    put("deno.lock", "lock");
    put("supabase/functions/_shared/phone.ts", "import");
    await refused("licenses");
    await refused("phone");
  });

  it("refuses the phone set with one of its two files missing", async () => {
    put("deno.lock", "lock");
    expect(await refused("phone")).toContain("missing from this set: supabase/functions/_shared/phone.ts");
  });

  it("refuses a symbolic link", async () => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    try {
      writeFileSync(join(outside, "elsewhere"), "new");
      mkdirSync(join(dir, dirname(LICENSES)), { recursive: true });
      symlinkSync(join(outside, "elsewhere"), join(dir, LICENSES));
      expect(await refused("licenses")).toContain(`Committed nothing: ${LICENSES} is not a regular file.`);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a library file outside the two library folders", async () => {
    putLibrary();
    put("two42-mls-ios/rust/src/lib.rs", "fn main() {}");
    expect(await refused("library")).toContain("not a file of this set: two42-mls-ios/rust/src/lib.rs");
  });

  it("refuses an Android file in the iPhone build's folder", async () => {
    putLibrary();
    put("two42-mls-ios/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so", "swapped");
    await refused("library");
  });

  it("refuses a third folder beside the two builds", async () => {
    putLibrary();
    put("two42-mls-notices/licenses.json", "{}");
    await refused("library");
  });

  it.each([
    ["iPhone", { ios: false }],
    ["Android", { android: false }],
  ])("refuses the library without the %s build", async (platform, which) => {
    putLibrary(which);
    expect(await refused("library")).toContain(`the ${platform} build's files are missing`);
  });

  it("refuses a build folder with no library in it", async () => {
    putLibrary();
    rmSync(join(dir, "two42-mls-ios", FRAMEWORK, "ios-arm64"), { recursive: true });
    expect(await refused("library")).toContain("the iPhone build holds no .a file");
  });

  it("refuses a library that does not match the hash it was uploaded with", async () => {
    putLibrary();
    put(`two42-mls-ios/${FRAMEWORK}/ios-arm64/libtwo42_mls_core.a`, "damaged");
    expect(await refused("library")).toContain("two42-mls-ios's files do not match the hashes it was uploaded with");
  });

  it("refuses an unknown set and a missing input", async () => {
    put(LICENSES, "new");
    await refused("everything");
    const { state, fetchImpl } = fakeApi();
    const result = await run({ ...env("licenses"), GH_TOKEN: "" }, fetchImpl);
    expect(result.status).toBe(1);
    expect(state.calls).toEqual([]);
  });
});
