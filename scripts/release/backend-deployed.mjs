#!/usr/bin/env node
// Passes when the last run that deployed production's migrations and edge
// functions succeeded and was for a release tag or a newer one. Run by a
// web-only Deploy release run before it puts a website live. See
// scripts/README.md.
import { pathToFileURL } from "node:url";
import { DEPLOY_WORKFLOW, githubClient, tagOfRun } from "./app-store-live.mjs";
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

async function lastBackendDeploy(github) {
  const listed = await github(`/actions/workflows/${DEPLOY_WORKFLOW}/runs?per_page=100`);
  // Listed newest first.
  for (const run of listed.workflow_runs) {
    const tag = tagOfRun(run.display_title);
    if (!tag || run.status !== "completed") continue;
    const { jobs } = await github(`/actions/runs/${run.id}/jobs?per_page=100`);
    const result = backendResult(jobs);
    if (result) return { tag, result };
  }
  return null;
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
