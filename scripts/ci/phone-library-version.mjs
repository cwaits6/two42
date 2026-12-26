#!/usr/bin/env node
// The edge functions name their own copy of libphonenumber-js, and it must be
// the release the web app's lock file resolves: both normalize the same phone
// numbers. Renovate moves only the web app's copy.
//
//   node scripts/ci/phone-library-version.mjs           print the versions; never fails on a difference
//   node scripts/ci/phone-library-version.mjs --check   fail unless the edge functions and deno.lock are on the web version
//   node scripts/ci/phone-library-version.mjs --write   move phone.ts to the web version and drop other versions from deno.lock
//
// --write never adds to deno.lock: Deno does, on the next unfrozen run. It
// never touches package.json or package-lock.json.

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const WEB_LOCK = "package-lock.json";
export const EDGE_SOURCE = "supabase/functions/_shared/phone.ts";
export const EDGE_LOCK = "deno.lock";

const NAME = "libphonenumber-js";
// The version is read from a pull request's files and written into source and
// into the run's outputs, so only a plain release number is ever accepted.
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const SPECIFIER = /(["'])npm:libphonenumber-js@([^"']*)\1/g;

function plain(version) {
  return typeof version === "string" && VERSION.test(version) ? version : null;
}

/** The release package-lock.json resolves for the web app, or null. */
export function webVersion(lockText) {
  let lock;
  try {
    lock = JSON.parse(lockText);
  } catch {
    return null;
  }
  return plain(lock?.packages?.[`node_modules/${NAME}`]?.version);
}

/** The release phone.ts imports, or null when it names none or more than one. */
export function edgeVersion(sourceText) {
  const found = [...sourceText.matchAll(SPECIFIER)].map((m) => m[2]);
  return found.length === 1 ? plain(found[0]) : null;
}

/** Every libphonenumber-js key in deno.lock's `specifiers` and `npm` maps. */
export function lockEntries(denoLockText) {
  const lock = JSON.parse(denoLockText);
  return {
    specifiers: Object.keys(lock.specifiers ?? {}).filter((k) => k.startsWith(`npm:${NAME}@`)),
    packages: Object.keys(lock.npm ?? {}).filter((k) => k.startsWith(`${NAME}@`)),
  };
}

/** Why the three files are not on one release; empty when they are. */
export function problems({ webLock, edgeSource, edgeLock }) {
  const web = webVersion(webLock);
  if (!web) return [`${WEB_LOCK} resolves no ${NAME} release`];
  const found = [];
  const edge = edgeVersion(edgeSource);
  if (edge !== web) {
    found.push(`${EDGE_SOURCE} imports ${NAME} ${edge ?? "(no single release)"}, and ${WEB_LOCK} resolves ${web}`);
  }
  let entries;
  try {
    entries = lockEntries(edgeLock);
  } catch {
    return [...found, `${EDGE_LOCK} is not valid JSON`];
  }
  const wantSpecifier = `npm:${NAME}@${web}`;
  const wantPackage = `${NAME}@${web}`;
  if (!entries.specifiers.includes(wantSpecifier)) found.push(`${EDGE_LOCK} has no specifier for ${NAME} ${web}`);
  if (!entries.packages.includes(wantPackage)) found.push(`${EDGE_LOCK} has no package entry for ${NAME} ${web}`);
  const extra = [
    ...entries.specifiers.filter((k) => k !== wantSpecifier),
    ...entries.packages.filter((k) => k !== wantPackage),
  ];
  if (extra.length) found.push(`${EDGE_LOCK} still holds another ${NAME} release (${extra.length} ${extra.length === 1 ? "entry" : "entries"})`);
  return found;
}

/**
 * phone.ts on the web version, and deno.lock without any other release's
 * entries. Throws when the web version or the import cannot be read.
 */
export function rewrite({ webLock, edgeSource, edgeLock }) {
  const web = webVersion(webLock);
  if (!web) throw new Error(`${WEB_LOCK} resolves no ${NAME} release`);
  if ([...edgeSource.matchAll(SPECIFIER)].length !== 1) {
    throw new Error(`${EDGE_SOURCE} does not import exactly one ${NAME} release`);
  }
  const lock = JSON.parse(edgeLock);
  for (const key of Object.keys(lock.specifiers ?? {})) {
    if (key.startsWith(`npm:${NAME}@`) && key !== `npm:${NAME}@${web}`) delete lock.specifiers[key];
  }
  for (const key of Object.keys(lock.npm ?? {})) {
    if (key.startsWith(`${NAME}@`) && key !== `${NAME}@${web}`) delete lock.npm[key];
  }
  return {
    edgeSource: edgeSource.replace(SPECIFIER, (_all, quote) => `${quote}npm:${NAME}@${web}${quote}`),
    edgeLock: `${JSON.stringify(lock, null, 2)}\n`,
  };
}

function read(root) {
  return {
    webLock: readFileSync(join(root, WEB_LOCK), "utf8"),
    edgeSource: readFileSync(join(root, EDGE_SOURCE), "utf8"),
    edgeLock: readFileSync(join(root, EDGE_LOCK), "utf8"),
  };
}

/** Runs one mode against the files under `root`; returns the exit status. */
export function main(mode, root, env, out) {
  const files = read(root);
  if (mode === "--write") {
    const next = rewrite(files);
    writeFileSync(join(root, EDGE_SOURCE), next.edgeSource);
    writeFileSync(join(root, EDGE_LOCK), next.edgeLock);
    out(`${EDGE_SOURCE} now imports ${NAME} ${webVersion(files.webLock)}`);
    return 0;
  }
  const found = problems(files);
  const web = webVersion(files.webLock) ?? "not found";
  const edge = edgeVersion(files.edgeSource) ?? "not found";
  out(`${WEB_LOCK}: ${NAME} ${web}`);
  out(`${EDGE_SOURCE}: ${NAME} ${edge}`);
  for (const p of found) out(p);
  if (mode === "--check") return found.length ? 1 : 0;
  if (mode !== undefined) throw new Error(`unknown option ${mode}`);

  const match = found.length === 0;
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `match=${match}\nweb=${web}\nedge=${edge}\n`);
  }
  if (env.GITHUB_STEP_SUMMARY) {
    const line = match
      ? `The web app and the edge functions are both on ${NAME} ${web}.`
      : `The web app resolves ${NAME} ${web}; the edge functions are not on it: ${found.join("; ")}.`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main(process.argv[2], process.cwd(), process.env, (line) => process.stdout.write(`${line}\n`));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
