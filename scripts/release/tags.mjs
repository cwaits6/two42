import { execFileSync } from "node:child_process";

export const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
export const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** Negative when a is the older version. Takes `1.2.3` or `v1.2.3`. */
export function compareVersions(a, b) {
  const parts = (value) => {
    const match = VERSION.exec(String(value).replace(/^v/, ""));
    if (!match) throw new Error(`Not a version: ${value}`);
    return match.slice(1).map(Number);
  };
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

export function git(args, cwd = process.cwd()) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Every release tag in the checkout, newest first. */
export function releaseTags(cwd = process.cwd()) {
  return git(["tag", "--list", "v*"], cwd)
    .split("\n")
    .filter((tag) => RELEASE_TAG.test(tag))
    .sort((a, b) => compareVersions(b, a));
}
