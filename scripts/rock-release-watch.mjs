// Compares the Rock version the test Rock installs with the newest Rock
// release. Reads tag names, one per line, on stdin; prints the newer release
// when there is one and nothing when the pin is current.
//
// Rock publishes versions as git tags, not GitHub releases. A release is a tag
// made only of dot-separated numbers: suffixed tags (-alpha, -beta, -pre, -ns)
// are pre-releases, and the rest (rr-v1.0, rm-1.2.1.0, ...) are not versions.

import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const RELEASE = /^\d+(\.\d+)+$/;

/** The numeric parts of a release tag, or null for anything else. */
export function parseRelease(tag) {
  const name = tag.trim();
  return RELEASE.test(name) ? name.split(".").map(Number) : null;
}

/** Compares two parsed versions; missing parts count as zero. */
export function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/** The newest release among the tags, or null when none is a release. */
export function latestRelease(tags) {
  let latest = null;
  for (const tag of tags) {
    const version = parseRelease(tag);
    if (version && (!latest || compareVersions(version, latest.version) > 0)) {
      latest = { tag: tag.trim(), version };
    }
  }
  return latest?.tag ?? null;
}

/** The latest release when it is newer than the pin, otherwise null. */
export function newerRelease(pinned, tags) {
  const pin = parseRelease(pinned);
  if (!pin) throw new Error("The pinned Rock version is not a release version.");
  const latest = latestRelease(tags);
  if (!latest) throw new Error("No Rock release tag was found.");
  return compareVersions(parseRelease(latest), pin) > 0 ? latest : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pinned = readFileSync(process.argv[2], "utf8").trim();
  const tags = readFileSync(0, "utf8").split("\n").filter(Boolean);
  const newer = newerRelease(pinned, tags);
  if (newer) process.stdout.write(`${newer}\n`);
}
