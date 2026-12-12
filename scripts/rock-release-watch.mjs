// Compares the Rock version the test Rock installs with the newest Rock
// release every church can install. Reads Rock's release list, the JSON that
// rockrms.com/api/RockUpdate/GetReleasesList answers, on stdin; prints the
// newer release when there is one and nothing when the pin is current.
//
// A release marked RequiresEarlyAccess is open only to churches in Rock's
// Early Access program, so it is not one to move the test Rock to yet.

import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const RELEASE = /^\d+(\.\d+)+$/;

/** The numeric parts of a release version, or null for anything else. */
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

/**
 * The versions in Rock's release list that every church can install. An entry
 * counts only when it says outright that it needs no Early Access.
 */
export function generalReleases(list) {
  if (!Array.isArray(list)) throw new Error("Rock's release list is not a list.");
  return list
    .filter((entry) => entry?.RequiresEarlyAccess === false && entry?.IsProduction === true)
    .map((entry) => String(entry.SemanticVersion ?? "").trim())
    .filter((version) => parseRelease(version));
}

/** The newest release among the versions, or null when none is a release. */
export function latestRelease(versions) {
  let latest = null;
  for (const name of versions) {
    const version = parseRelease(name);
    if (version && (!latest || compareVersions(version, latest.version) > 0)) {
      latest = { name: name.trim(), version };
    }
  }
  return latest?.name ?? null;
}

/** The latest release when it is newer than the pin, otherwise null. */
export function newerRelease(pinned, versions) {
  const pin = parseRelease(pinned);
  if (!pin) throw new Error("The pinned Rock version is not a release version.");
  const latest = latestRelease(versions);
  // An empty or unreadable list must stop the run, not read as "up to date".
  if (!latest) throw new Error("Rock's release list names no release every church can install.");
  return compareVersions(parseRelease(latest), pin) > 0 ? latest : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pinned = readFileSync(process.argv[2], "utf8").trim();
  const newer = newerRelease(pinned, generalReleases(JSON.parse(readFileSync(0, "utf8"))));
  if (newer) process.stdout.write(`${newer}\n`);
}
