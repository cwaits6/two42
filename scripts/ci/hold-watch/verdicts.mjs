// One rule per kind of watcher: from what the source answered to whether the
// reason for the hold stands or is gone. Pure functions; run.mjs does the
// reading. Each throws when the reply does not hold what it needs, so a
// source that cannot be read fails the run.

import { OTEL_PACKAGES } from "./holds.mjs";
import { newestStable, parseVersion, satisfies, satisfiesCargo } from "./versions.mjs";

const NPM_NAME = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const FULL_VERSION = /^\d+\.\d+\.\d+$/;

/** The newest stable version a registry reply marks as latest. */
function latestOf(packument, name) {
  const latest = packument?.["dist-tags"]?.latest;
  if (typeof latest !== "string" || !packument?.versions?.[latest]) {
    throw new Error(`The registry reply for ${name} names no latest version.`);
  }
  return latest;
}

/**
 * A hold that waits for another package to accept the held one. Gone when
 * the newest release of `reads` accepts, in its peer range, any stable
 * version of the held package outside the held range. A peer range can stop
 * below the newest release, so the candidate is the newest version accepted.
 */
export function peerAccepts({ reads, peer, heldRange, readsPackument, peerPackument }) {
  const latest = latestOf(readsPackument, reads);
  if (!parseVersion(latest)) throw new Error(`The latest ${reads}, ${latest}, is not a stable version.`);
  const range = readsPackument.versions[latest].peerDependencies?.[peer];
  if (typeof range !== "string") {
    throw new Error(`${reads} ${latest} has no peer range for ${peer}.`);
  }
  const outside = Object.keys(peerPackument?.versions ?? {}).filter(
    (version) => parseVersion(version) && !satisfies(version, heldRange),
  );
  if (!peerPackument?.versions) throw new Error(`The registry reply for ${peer} lists no versions.`);
  const newest = newestStable(outside);
  const versions = { [reads]: latest };
  const read = `read ${reads} ${latest}, which accepts ${peer} "${range}"`;
  if (!newest) {
    return { status: "stands", versions, range, log: `${read}; no stable ${peer} is outside "${heldRange}"` };
  }
  const candidate = newestStable(outside.filter((version) => satisfies(version, range)));
  if (!candidate) {
    return {
      status: "stands",
      versions,
      range,
      log: `${read}; no ${peer} outside "${heldRange}" is inside that range, up to the newest, ${peer} ${newest}`,
    };
  }
  return { status: "gone", versions, range, candidate, log: `${read}; ${peer} ${candidate} is inside that range` };
}

/**
 * A hold on a set of packages that must move together. Gone when the latest
 * release of every one is a stable version outside the held range.
 */
export function allStable({ heldRange, packuments }) {
  const names = Object.keys(packuments).sort();
  if (names.length === 0) throw new Error("package.json installs none of the held packages.");
  const versions = {};
  const behind = [];
  for (const name of names) {
    const latest = latestOf(packuments[name], name);
    versions[name] = latest;
    if (!parseVersion(latest) || satisfies(latest, heldRange)) behind.push(name);
  }
  const read = `read ${names.map((name) => `${name} ${versions[name]}`).join(", ")}`;
  return behind.length
    ? { status: "stands", versions, log: `${read}; still inside "${heldRange}": ${behind.join(", ")}` }
    : { status: "gone", versions, log: `${read}; every one is outside "${heldRange}"` };
}

/**
 * The Node hold. Gone when Vercel's page lists a major newer than the one
 * `engines.node` names. With nothing newer, the hold is due for review once
 * `today` reaches `reviewBy`. Dates are `YYYY-MM-DD`.
 */
export function vercelNode({ page, enginesNode, reviewBy, today }) {
  const heldMajor = Number(/^\d+/.exec(String(enginesNode ?? ""))?.[0] ?? NaN);
  if (!Number.isInteger(heldMajor)) throw new Error(`Cannot read a Node major from engines.node "${enginesNode}".`);
  const listed = [...String(page ?? "").matchAll(/\*\*(\d+)\.x\*\*/g)].map((match) => Number(match[1]));
  if (listed.length === 0) throw new Error("No versions found on the Vercel page; its format changed.");
  const majors = [...new Set(listed)].sort((a, b) => a - b);
  const newest = majors[majors.length - 1];
  const read = `read Vercel's list, ${majors.map((major) => `${major}.x`).join(", ")}; engines.node is ${enginesNode}`;
  if (newest > heldMajor) {
    return { status: "gone", versions: { node: String(newest) }, log: `${read}; Node ${newest} is newer` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewBy) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error(`Cannot read the review date "${reviewBy}" or today's date "${today}".`);
  }
  if (today >= reviewBy) {
    return { status: "review", date: reviewBy, heldMajor, log: `${read}; nothing newer, and the review date ${reviewBy} has passed` };
  }
  return { status: "stands", versions: {}, log: `${read}; nothing newer, and the review date is ${reviewBy}` };
}

/** The lines of a crates.io index file, parsed, without yanked releases. */
function crateReleases(index, name) {
  const releases = String(index ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line))
    .filter((release) => release.name === name && release.yanked !== true);
  if (releases.length === 0) throw new Error(`The crates.io index lists no release of ${name}.`);
  return releases;
}

/**
 * A Cargo hold that keeps a crate on the release another crate needs. Gone
 * when no stable release of the held crate meets both the held range and
 * what the newest stable release of `reads` asks for.
 */
export function cargoRequirement({ reads, crate, heldRange, readsIndex, crateIndex }) {
  const readsReleases = crateReleases(readsIndex, reads);
  const latest = newestStable(readsReleases.map((release) => release.vers));
  if (!latest) throw new Error(`The crates.io index lists no stable release of ${reads}.`);
  const release = readsReleases.find((entry) => entry.vers === latest);
  const dependency = (release.deps ?? []).find((dep) => dep.name === crate && dep.kind === "normal");
  if (typeof dependency?.req !== "string") throw new Error(`${reads} ${latest} does not depend on ${crate}.`);
  const range = dependency.req;
  const fits = crateReleases(crateIndex, crate)
    .map((entry) => entry.vers)
    .filter((version) => parseVersion(version))
    .filter((version) => satisfiesCargo(version, range) && satisfiesCargo(version, heldRange));
  const versions = { [reads]: latest };
  const read = `read ${reads} ${latest}, which needs ${crate} "${range}"`;
  const kept = newestStable(fits);
  return kept
    ? { status: "stands", versions, range, held: heldRange, log: `${read}; ${crate} ${kept} meets it inside "${heldRange}"` }
    : { status: "gone", versions, range, held: heldRange, log: `${read}; no ${crate} inside "${heldRange}" meets it` };
}

function probeJson(text, name, keys) {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error(`The ${name} probe gave no result; its job failed or did not run.`);
  }
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(`The ${name} probe's result is not JSON.`);
  }
  const ok =
    result !== null &&
    typeof result === "object" &&
    !Array.isArray(result) &&
    JSON.stringify(Object.keys(result).sort()) === JSON.stringify([...keys].sort()) &&
    (result.status === "stands" || result.status === "gone");
  if (!ok) throw new Error(`The ${name} probe's result does not have the expected shape.`);
  return result;
}

/**
 * The npm hold, from the probe job's result. The result crosses from a job
 * that ran newer code, so anything but the exact shape is refused.
 */
export function npmProbe(text) {
  const result = probeJson(text, "npm", ["status", "version"]);
  if (typeof result.version !== "string" || !FULL_VERSION.test(result.version)) {
    throw new Error("The npm probe's result does not name a version.");
  }
  const versions = { npm: result.version };
  return result.status === "gone"
    ? { status: "gone", versions, log: `read npm ${result.version}; the probe install passes` }
    : { status: "stands", versions, log: `read npm ${result.version}; the probe install still fails, or npm is inside the held range` };
}

/** The OpenTelemetry hold, from the probe job's result; checked the same way. */
export function otelTrace(text) {
  const result = probeJson(text, "OpenTelemetry", ["status", "versions", "missing", "reason"]);
  const names = Object.keys(result.versions ?? {}).sort();
  const versionsOk =
    JSON.stringify(names) === JSON.stringify([...OTEL_PACKAGES].sort()) &&
    names.every((name) => typeof result.versions[name] === "string" && FULL_VERSION.test(result.versions[name]));
  const missingOk =
    Array.isArray(result.missing) &&
    result.missing.length <= 200 &&
    result.missing.every((name) => typeof name === "string" && NPM_NAME.test(name));
  const reasonOk = ["traced", "not-traced", "install-failed", "build-failed"].includes(result.reason);
  if (!versionsOk || !missingOk || !reasonOk) {
    throw new Error("The OpenTelemetry probe's result does not have the expected shape.");
  }
  const versions = Object.fromEntries(names.map((name) => [name, result.versions[name]]));
  const read = `read ${names.map((name) => `${name} ${versions[name]}`).join(", ")}`;
  if ((result.status === "gone") !== (result.reason === "traced") || (result.status === "gone" && result.missing.length > 0)) {
    throw new Error("The OpenTelemetry probe's result contradicts itself.");
  }
  if (result.status === "gone") {
    return { status: "gone", versions, log: `${read}; the build traces every package on the list` };
  }
  const why = {
    "install-failed": "the install failed",
    "build-failed": "the build failed",
    "not-traced": `the build's trace leaves out ${result.missing.join(", ")}`,
  }[result.reason];
  return { status: "stands", versions, log: `${read}; ${why}` };
}
