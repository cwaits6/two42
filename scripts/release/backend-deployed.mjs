#!/usr/bin/env node
// Passes when the last run that deployed production's migrations and edge
// functions succeeded and was for a release tag or a newer one. Run by a
// web-only Deploy release run before it puts a website live. See
// scripts/README.md.
import { pathToFileURL } from "node:url";
import { githubClient, listDeployRuns, tagOfRun } from "./app-store-live.mjs";
import { RELEASE_TAG, compareVersions } from "./tags.mjs";

// Job name in the deploy workflow; the test holds it to the workflow file.
export const BACKEND_JOB = "Migrate production and deploy its functions";

/** How a finished deploy run's backend job ended, or null when the run had none to run. */
export function backendResult(jobs) {
  const conclusion = jobs.find((job) => job.name === BACKEND_JOB)?.conclusion ?? "skipped";
  return conclusion === "skipped" ? null : conclusion;
}

/**
 * Whether production's backend is ready for a tag's website. `last` is the
 * newest run that deployed the backend, as `{ tag, result }`, or null.
 */
export function backendCovers({ tag, last }) {
  if (!RELEASE_TAG.test(String(tag))) return { ok: false, reason: `Not a release tag: ${tag}` };
  const fix = `Run Deploy release for ${tag} with part: everything.`;
  if (!last) return { ok: false, reason: `No run has deployed migrations and functions for ${tag}. ${fix}` };
  if (last.result !== "success") {
    return { ok: false, reason: `The last deploy of migrations and functions, for ${last.tag}, did not succeed. ${fix}` };
  }
  // Functions older than the tag's would be missing what its website calls.
  if (compareVersions(last.tag, tag) < 0) {
    return { ok: false, reason: `Production's functions are from ${last.tag}, which is older than ${tag}. ${fix}` };
  }
  return { ok: true, reason: `Migrations and functions were deployed from ${last.tag}.` };
}

/**
 * The deploy run whose backend job finished last, as `{ tag, result }`, or
 * null. A re-run keeps its place in the list, so list order is not enough,
 * and every page is read: a re-run of an old run can sit past the first.
 */
export async function lastBackendDeploy(github) {
  const runs = (await listDeployRuns(github, { all: true }))
    .filter((run) => run.status === "completed" && tagOfRun(run.display_title))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  let last = null;
  for (const run of runs) {
    // A run that last changed before that job finished cannot hold a later one.
    if (last && Date.parse(run.updated_at) < last.finishedAt) break;
    const { jobs } = await github(`/actions/runs/${run.id}/jobs?per_page=100`);
    const result = backendResult(jobs);
    if (!result) continue;
    const finishedAt = Date.parse(jobs.find((job) => job.name === BACKEND_JOB).completed_at);
    if (!last || finishedAt > last.finishedAt) last = { tag: tagOfRun(run.display_title), result, finishedAt };
  }
  return last && { tag: last.tag, result: last.result };
}

async function main() {
  const tag = process.argv[2];
  for (const name of ["GITHUB_TOKEN", "GITHUB_REPOSITORY"]) {
    if (!process.env[name]) throw new Error(`${name} is not set.`);
  }
  const github = githubClient({ token: process.env.GITHUB_TOKEN, repository: process.env.GITHUB_REPOSITORY });
  const { ok, reason } = backendCovers({ tag, last: await lastBackendDeploy(github) });
  console.log(`::${ok ? "notice" : "error"}::${reason}`);
  if (!ok) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.log(`::error::${error instanceof Error ? error.message : "The check failed."}`);
    process.exitCode = 1;
  });
}
