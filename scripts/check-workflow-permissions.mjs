#!/usr/bin/env node
// A job that calls a workflow in this repository (`uses: ./.github/workflows/x.yml`)
// must grant at least what every job in the called file asks for. GitHub checks
// this before a run starts, skipped jobs included, and refuses the whole run with
// "startup failure" when a job asks for more. Workflows that run only on a release
// or by hand never meet that refusal in a pull request, so this check does.
//
// Usage: node scripts/check-workflow-permissions.mjs [workflows dir]

import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

const LEVEL = { none: 0, read: 1, write: 2 };
const SCOPES = [
  "actions",
  "artifact-metadata",
  "attestations",
  "checks",
  "contents",
  "deployments",
  "discussions",
  "id-token",
  "issues",
  "models",
  "packages",
  "pages",
  "pull-requests",
  "repository-projects",
  "security-events",
  "statuses",
];

/** A `permissions:` value as a scope → level map, or null when it is not set. */
export function permissionMap(value) {
  if (value === undefined || value === null) return null;
  if (value === "read-all" || value === "write-all") {
    const level = value === "read-all" ? "read" : "write";
    return Object.fromEntries(SCOPES.map((s) => [s, level]));
  }
  if (typeof value === "object") return { ...value };
  throw new Error(`unknown permissions value: ${JSON.stringify(value)}`);
}

/** What a job asks for: its own block, else its workflow's, else null (inherits). */
function jobPermissions(workflow, job) {
  return permissionMap(job.permissions) ?? permissionMap(workflow.permissions);
}

/**
 * Problems for every local reusable-workflow call in `workflows`, a map of
 * file name → parsed workflow. A caller with no permissions anywhere runs with
 * the repository default, which this check cannot see, so it is skipped.
 */
export function findPermissionProblems(workflows) {
  const problems = [];
  for (const [callerFile, caller] of Object.entries(workflows)) {
    for (const [callerJobId, callerJob] of Object.entries(caller?.jobs ?? {})) {
      const uses = typeof callerJob?.uses === "string" ? callerJob.uses : "";
      if (!uses.startsWith("./.github/workflows/")) continue;
      const calledFile = posix.basename(uses.split("@")[0]);
      const called = workflows[calledFile];
      if (!called) {
        problems.push(
          `${callerFile} job ${callerJobId} calls ${calledFile}, which does not exist`,
        );
        continue;
      }
      const granted = jobPermissions(caller, callerJob);
      if (!granted) continue;
      for (const [jobId, job] of Object.entries(called.jobs ?? {})) {
        const asked = jobPermissions(called, job);
        if (!asked) continue;
        for (const [scope, level] of Object.entries(asked)) {
          const want = LEVEL[level] ?? 0;
          const have = LEVEL[granted[scope] ?? "none"] ?? 0;
          if (want > have) {
            problems.push(
              `${callerFile} job ${callerJobId} grants ${scope}: ${granted[scope] ?? "none"}, ` +
                `but ${calledFile} job ${jobId} asks for ${scope}: ${level}`,
            );
          }
        }
      }
    }
  }
  return problems;
}

/** Parses every workflow file in `dir`. */
export function loadWorkflows(dir) {
  const workflows = {};
  for (const name of readdirSync(dir)) {
    if (!/\.ya?ml$/.test(name)) continue;
    workflows[name] = parse(readFileSync(join(dir, name), "utf8"));
  }
  return workflows;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = findPermissionProblems(
    loadWorkflows(process.argv[2] ?? ".github/workflows"),
  );
  for (const p of problems) process.stderr.write(`${p}\n`);
  process.exitCode = problems.length ? 1 : 0;
}
