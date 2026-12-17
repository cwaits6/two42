import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mobileChanged, withoutVersionLine } from "./mobile-changed.mjs";
import { compareVersions, releaseTags } from "./tags.mjs";

const config = (version, name = "two42") =>
  `export default {\n  name: "${name}",\n  version: "${version}", // x-release-please-version\n};\n`;

let repo;
let parent;

function git(...args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

// Plumbing, so the fixture never depends on the machine's commit settings.
function release(tag, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git("add", "-A");
  const tree = git("write-tree");
  parent = git("commit-tree", tree, "-m", tag, ...(parent ? ["-p", parent] : []));
  git("update-ref", `refs/tags/${tag}`, parent);
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "mobile-changed-"));
  git("init", "--quiet");
  release("v1.0.0", { "mobile/app.config.ts": config("1.0.0"), "mobile/src/a.ts": "a\n", "app/page.tsx": "1\n" });
  release("v1.1.0", { "mobile/app.config.ts": config("1.1.0"), "app/page.tsx": "2\n" });
  release("v1.2.0", { "mobile/app.config.ts": config("1.2.0"), "mobile/src/a.ts": "b\n" });
  release("v1.3.0", { "mobile/app.config.ts": config("1.3.0", "renamed") });
  release("v1.10.0", { "docs/x.md": "x\n" });
  git("update-ref", "refs/tags/v1.10.0-rc.1", parent);
  git("update-ref", "refs/tags/vnext", parent);
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("mobileChanged", () => {
  it("is false when only the version line and files outside mobile/ differ", () => {
    expect(mobileChanged("v1.0.0", "v1.1.0", repo)).toBe(false);
  });

  it("is true when a file under mobile/ differs", () => {
    expect(mobileChanged("v1.1.0", "v1.2.0", repo)).toBe(true);
    expect(mobileChanged("v1.0.0", "v1.2.0", repo)).toBe(true);
  });

  it("is true when the app config differs beyond its version line", () => {
    expect(mobileChanged("v1.2.0", "v1.3.0", repo)).toBe(true);
  });

  it("is false when nothing under mobile/ differs at all", () => {
    expect(mobileChanged("v1.3.0", "v1.10.0", repo)).toBe(false);
  });

  it("refuses anything but a release tag", () => {
    expect(() => mobileChanged("main", "v1.0.0", repo)).toThrow("Not a release tag");
    expect(() => mobileChanged("v1.0.0", "--output=x", repo)).toThrow("Not a release tag");
  });

  it("fails for a tag that does not exist", () => {
    expect(() => mobileChanged("v1.0.0", "v9.9.9", repo)).toThrow();
  });
});

describe("withoutVersionLine", () => {
  it("drops only the marked line", () => {
    expect(withoutVersionLine(config("1.0.0"))).toBe(withoutVersionLine(config("2.0.0")));
    expect(withoutVersionLine(config("1.0.0"))).toContain('name: "two42"');
  });
});

describe("release tags", () => {
  it("lists release tags only, newest first by number", () => {
    expect(releaseTags(repo)).toEqual(["v1.10.0", "v1.3.0", "v1.2.0", "v1.1.0", "v1.0.0"]);
  });

  it("compares versions by number, with or without the v", () => {
    expect(compareVersions("1.10.0", "v1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("v0.40.0", "0.40.0")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBeLessThan(0);
    expect(() => compareVersions("dev", "1.0.0")).toThrow("Not a version");
  });
});
