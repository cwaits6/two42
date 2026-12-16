#!/usr/bin/env node
// Prints `changed` when anything under mobile/ differs between two release
// tags, else `same`. See scripts/README.md.
import { pathToFileURL } from "node:url";
import { RELEASE_TAG, git } from "./tags.mjs";

const VERSION_FILE = "mobile/app.config.ts";
// release-please rewrites the line carrying this mark on every release, so a
// plain diff of mobile/ is never empty.
const VERSION_MARK = "x-release-please-version";

export function withoutVersionLine(text) {
  return text
    .split("\n")
    .filter((line) => !line.includes(VERSION_MARK))
    .join("\n");
}

export function mobileChanged(from, to, cwd = process.cwd()) {
  for (const tag of [from, to]) {
    if (!RELEASE_TAG.test(tag)) throw new Error(`Not a release tag: ${tag}`);
  }
  const [a, b] = [`refs/tags/${from}`, `refs/tags/${to}`];
  const files = git(["diff", "--name-only", "--no-renames", a, b, "--", "mobile/"], cwd)
    .split("\n")
    .filter(Boolean);
  if (files.length === 0) return false;
  if (files.some((file) => file !== VERSION_FILE)) return true;
  const read = (ref) => withoutVersionLine(git(["show", `${ref}:${VERSION_FILE}`], cwd));
  return read(a) !== read(b);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    console.error("Usage: node scripts/release/mobile-changed.mjs <from tag> <to tag>");
    process.exit(2);
  }
  console.log(mobileChanged(from, to) ? "changed" : "same");
}
