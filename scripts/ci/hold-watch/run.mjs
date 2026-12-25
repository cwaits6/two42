#!/usr/bin/env node
// The weekly hold watchers. For each hold in holds.mjs that is still in
// renovate.json5: read what the hold waits for, log the versions and the
// verdict, and open one issue when the reason for the hold is gone.
//
// This is the only code that runs with the token that opens issues, so it
// imports nothing outside Node and this folder and runs no other program. The
// two watchers that must install or build a newer version do that in jobs of
// their own and hand over a result, which verdicts.mjs checks before use.
//
// Usage: node scripts/ci/hold-watch/run.mjs [--dry-run] [--hold=<id>]
//   --dry-run   log the issue each watcher would open and open none; also the
//               mode when GH_TOKEN is not set
// Environment: HOLD (a hold id, or "all"), GH_TOKEN, GH_REPO, GITHUB_SHA,
//   NPM_PROBE and OTEL_PROBE (the probe jobs' results).

import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { HOLDS, selectHolds } from "./holds.mjs";
import { createIssue, decide, issueBody, issueTitle, listWatcherIssues } from "./issues.mjs";
import { parseRenovateConfig, presentHolds } from "./renovate-config.mjs";
import { allStable, cargoRequirement, npmProbe, otelTrace, peerAccepts, vercelNode } from "./verdicts.mjs";

const NPM_REGISTRY = "https://registry.npmjs.org";
const CRATES_INDEX = "https://index.crates.io";
const VERCEL_NODE_PAGE = "https://vercel.com/docs/functions/runtimes/node-js/node-js-versions.md";

async function read(fetch, url, headers = {}) {
  let response;
  try {
    response = await fetch(url, { headers: { "User-Agent": "hold-watch", ...headers } });
  } catch (error) {
    throw new Error(`Could not reach ${url}: ${error.message}`);
  }
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return response;
}

/** A package's registry entry, in the short form that keeps each version's peer ranges. */
export async function readPackument(fetch, name) {
  const url = `${NPM_REGISTRY}/${name.replace("/", "%2F")}`;
  const response = await read(fetch, url, { Accept: "application/vnd.npm.install-v1+json" });
  return response.json();
}

/** A crate's file in the crates.io index: one JSON line for each release. */
async function readCrateIndex(fetch, name) {
  const folders = { 1: "1", 2: "2", 3: `3/${name[0]}` };
  const path = `${folders[name.length] ?? `${name.slice(0, 2)}/${name.slice(2, 4)}`}/${name}`;
  return (await read(fetch, `${CRATES_INDEX}/${path}`)).text();
}

/** Reads one hold's source and returns its verdict. */
async function verdictFor(hold, { fetch, env, packageJson, today }) {
  const { watch } = hold;
  const heldRange = hold.rules[0].allowedVersions;
  switch (watch.kind) {
    case "peer":
      return peerAccepts({
        reads: watch.reads,
        peer: watch.peer,
        heldRange,
        readsPackument: await readPackument(fetch, watch.reads),
        peerPackument: await readPackument(fetch, watch.peer),
      });
    case "all-stable": {
      const names = Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies })
        .filter((name) => name.startsWith(watch.prefix))
        .sort();
      const packuments = {};
      for (const name of names) packuments[name] = await readPackument(fetch, name);
      return allStable({ heldRange, packuments });
    }
    case "vercel-node":
      return vercelNode({
        page: await (await read(fetch, VERCEL_NODE_PAGE)).text(),
        enginesNode: packageJson.engines?.node,
        reviewBy: watch.reviewBy,
        today,
      });
    case "cargo-requirement":
      return cargoRequirement({
        reads: watch.reads,
        crate: watch.crate,
        heldRange,
        readsIndex: await readCrateIndex(fetch, watch.reads),
        crateIndex: await readCrateIndex(fetch, watch.crate),
      });
    case "npm-probe":
      return npmProbe(env[watch.probe.env]);
    case "otel-trace":
      return otelTrace(env[watch.probe.env]);
    default:
      throw new Error(`No watcher of kind "${watch.kind}".`);
  }
}

/**
 * Runs the selected watchers. One that fails is logged and the rest still
 * run; main() exits 1 when `failed` is not empty. Returns the ids that
 * failed and the issues opened (or, in a dry run, that would be).
 */
export async function runWatchers({
  holds = HOLDS,
  select,
  configText,
  packageJson,
  env = {},
  fetch,
  today,
  dryRun = false,
  log = () => {},
}) {
  const failed = [];
  const opened = [];
  const selected = selectHolds(select, holds);
  const present = presentHolds(parseRenovateConfig(configText), holds);
  const watched = selected.filter((hold) => {
    if (present.has(hold.id)) return true;
    log(`${hold.id}: the hold is gone from renovate.json5; nothing to watch.`);
    return false;
  });
  if (watched.length === 0) return { failed, opened };

  const repo = env.GH_REPO;
  const token = env.GH_TOKEN;
  let issues = [];
  let issuesError = null;
  if (repo) {
    try {
      issues = await listWatcherIssues({ fetch, repo, token });
    } catch (error) {
      issuesError = error;
    }
  } else if (dryRun) {
    log("GH_REPO is not set: this dry run reads no issues, so it shows what a first run would open.");
  } else {
    issuesError = new Error("GH_REPO is not set.");
  }

  for (const hold of watched) {
    try {
      if (dryRun && hold.watch.probe && env[hold.watch.probe.env] === undefined) {
        log(`${hold.id}: skipped: ${hold.watch.probe.env} is not set. Run ${hold.watch.probe.script} for its result.`);
        continue;
      }
      const verdict = await verdictFor(hold, { fetch, env, packageJson, today });
      log(`${hold.id}: ${verdict.log}; verdict: ${verdict.status === "stands" ? "the reason stands" : verdict.status === "review" ? "due for review" : "the reason is gone"}.`);
      if (verdict.status === "stands") continue;
      if (issuesError) throw issuesError;
      const decision = decide({ hold, verdict, issues });
      if (!decision.open) {
        log(`${hold.id}: no issue opened: ${decision.reason}.`);
        continue;
      }
      const title = issueTitle(hold, verdict);
      const body = issueBody({
        hold,
        verdict,
        parts: present.get(hold.id).parts,
        repo: repo ?? "<owner>/<repo>",
        sha: env.GITHUB_SHA ?? "main",
      });
      if (dryRun) {
        log(`${hold.id}: would open an issue (${decision.reason}):\n\n${title}\n\n${body}\n`);
        opened.push({ hold: hold.id, title, body });
        continue;
      }
      const number = await createIssue({ fetch, repo, token, title, body });
      log(`${hold.id}: opened issue #${number} (${decision.reason}).`);
      opened.push({ hold: hold.id, title, body, number });
    } catch (error) {
      log(`${hold.id}: failed: ${error.message}`);
      failed.push(hold.id);
    }
  }
  return { failed, opened };
}

/**
 * The command. Returns the exit code: 1 when a watcher failed or the run
 * could not start, so a source that cannot be read never ends a run green.
 */
export async function main({ args, env, readText, fetch, today, out, err, holds = HOLDS }) {
  const holdArg = args.find((arg) => arg.startsWith("--hold="))?.slice("--hold=".length);
  const dryRun = args.includes("--dry-run") || !env.GH_TOKEN;
  try {
    const { failed } = await runWatchers({
      holds,
      select: holdArg ?? env.HOLD,
      configText: readText("renovate.json5"),
      packageJson: JSON.parse(readText("package.json")),
      env,
      fetch,
      today,
      dryRun,
      log: (line) => out(`${line}\n`),
    });
    if (failed.length === 0) return 0;
    err(`Failed: ${failed.join(", ")}\n`);
  } catch (error) {
    err(`${error.message}\n`);
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../../../", import.meta.url);
  process.exitCode = await main({
    args: process.argv.slice(2),
    env: process.env,
    readText: (path) => readFileSync(new URL(path, root), "utf8"),
    fetch: globalThis.fetch,
    today: new Date().toISOString().slice(0, 10),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
