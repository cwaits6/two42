#!/usr/bin/env node
// The npm hold's probe: can the newest npm outside the held range run the
// lockfile-only install that Renovate runs? It runs that npm, a version newer
// than the project uses, so its job has read access and no secret; run.mjs
// reads the result in the job that opens issues.
//
// Usage: node scripts/ci/hold-watch/probe-npm.mjs [--selected]
//   --selected   only print `watch=true|false`: whether this run covers the hold

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { HOLDS, selectHolds } from "./holds.mjs";
import { parseRenovateConfig, presentHolds } from "./renovate-config.mjs";
import { readPackument } from "./run.mjs";
import { newestStable, parseVersion, satisfies } from "./versions.mjs";

const HOLD_ID = "npm-12-guard";

/** Whether a run for `select` covers the hold `id`, and the hold is still in the config. */
export function isWatched(id, select, configText, holds = HOLDS) {
  const selected = selectHolds(select, holds).some((hold) => hold.id === id);
  return selected && presentHolds(parseRenovateConfig(configText), holds).has(id);
}

/**
 * The probe. `install(version, dir)` runs the install and returns
 * `{ status, output }`. Throws when the registry cannot be read, or when the
 * install fails for a reason other than the one the hold waits on.
 */
export async function probeNpm({ fetch, heldRange, install, log = () => {} }) {
  const packument = await readPackument(fetch, "npm");
  const stable = Object.keys(packument?.versions ?? {}).filter((version) => parseVersion(version));
  if (stable.length === 0) throw new Error("The registry reply for npm lists no stable version.");
  const version = newestStable(stable.filter((candidate) => !satisfies(candidate, heldRange)));
  if (!version) {
    const newest = newestStable(stable);
    log(`npm ${newest} is the newest, inside the held range "${heldRange}".`);
    return { status: "stands", version: newest };
  }
  const { status, output } = install(version);
  log(output);
  if (status === 0) {
    log(`npm ${version} runs the lockfile-only install.`);
    return { status: "gone", version };
  }
  if (output.includes("EALLOWREMOTE")) {
    log(`npm ${version} still fails with EALLOWREMOTE.`);
    return { status: "stands", version };
  }
  // Any other failure says nothing about the bug, so it must not pass.
  throw new Error(`The probe install with npm ${version} failed for another reason.`);
}

function install(version) {
  const dir = mkdtempSync(join(tmpdir(), "npm-probe-"));
  writeFileSync(join(dir, "package.json"), '{"name":"probe","version":"1.0.0","private":true}\n');
  // The same kind of install Renovate runs. @tailwindcss/oxide pulls in the
  // optional wasm package whose bundled dependencies trip the bug.
  const result = spawnSync(
    "npx",
    ["-y", `npm@${version}`, "install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "@tailwindcss/oxide"],
    { cwd: dir, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

/**
 * The command. Returns the exit code: 1 when the probe could not give a
 * result. `output(line)` writes a line to the step's outputs.
 */
export async function main({ args, env, configText, fetch, install, output, log, err, holds = HOLDS }) {
  try {
    if (args.includes("--selected")) {
      log(`watch=${isWatched(HOLD_ID, env.HOLD, configText, holds)}`);
      return 0;
    }
    const hold = holds.find((entry) => entry.id === HOLD_ID);
    const result = await probeNpm({ fetch, heldRange: hold.rules[0].allowedVersions, install, log });
    output(`result=${JSON.stringify(result)}`);
    log(`result=${JSON.stringify(result)}`);
    return 0;
  } catch (error) {
    err(`${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../../../", import.meta.url);
  process.exitCode = await main({
    args: process.argv.slice(2),
    env: process.env,
    configText: readFileSync(new URL("renovate.json5", root), "utf8"),
    fetch: globalThis.fetch,
    install,
    output: (line) => {
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
    },
    log: (line) => process.stdout.write(`${line}\n`),
    err: (text) => process.stderr.write(text),
  });
}
