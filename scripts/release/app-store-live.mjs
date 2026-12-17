#!/usr/bin/env node
// Releases the website for the iPhone version that is live on the App Store.
// Run by .github/workflows/app-store-release.yml. See scripts/README.md.
import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mobileChanged } from "./mobile-changed.mjs";
import { RELEASE_TAG, VERSION, compareVersions, releaseTags } from "./tags.mjs";

export const DEPLOY_WORKFLOW = "deploy-release.yml";
// Job names in the deploy workflow. A run that skipped the build never tried
// to release the website; the test holds these to the workflow file.
export const BUILD_JOB = "Build the app for production";
export const PROMOTE_JOB = "Put the new app live";

const LIVE_STATE = "READY_FOR_DISTRIBUTION";
// A failed release fails this check, which is what tells the maintainer, but
// only for this long: the check runs every 15 minutes and would fail each time.
const FAILURE_IS_NEWS_MS = 60 * 60_000;

const base64url = (value) => Buffer.from(value).toString("base64url");

/** A short-lived App Store Connect API token, signed with the team key. */
export function appStoreToken({ keyId, issuerId, privateKey, now = Date.now() }) {
  const issued = Math.floor(now / 1000);
  const head = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({ iss: issuerId, iat: issued, exp: issued + 300, aud: "appstoreconnect-v1" }),
  );
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
    // A secret pasted on one line carries its line breaks as \n.
    key: createPrivateKey(privateKey.replace(/\\n/g, "\n")),
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${claims}.${signature.toString("base64url")}`;
}

export function liveVersionsUrl(appId) {
  if (!/^\d+$/.test(String(appId))) throw new Error("The App Store app id must be a number.");
  const query = new URLSearchParams({
    "filter[platform]": "IOS",
    "filter[appVersionState]": LIVE_STATE,
    "fields[appStoreVersions]": "versionString,appVersionState,platform",
    limit: "10",
  });
  return `https://api.appstoreconnect.apple.com/v1/apps/${appId}/appStoreVersions?${query}`;
}

/** The live iPhone version in an appStoreVersions response, or null when none is live. */
export function liveVersionFrom(body) {
  if (typeof body !== "object" || body === null || !Array.isArray(body.data)) {
    throw new Error("The App Store Connect response has no version list.");
  }
  // The state is checked again here, so a filter Apple ignored cannot pass a
  // version that is still in review.
  const live = body.data
    .map((row) => row?.attributes ?? {})
    .filter((attributes) => attributes.appVersionState === LIVE_STATE && attributes.platform === "IOS")
    .map((attributes) => attributes.versionString)
    .filter((version) => typeof version === "string");
  const versions = [...new Set(live)];
  if (versions.length > 1) throw new Error("App Store Connect reports more than one live iPhone version.");
  return versions[0] ?? null;
}

export function runTitle(tag, part) {
  return `Deploy ${tag} (${part})`;
}

/** The tag a deploy run was for, read from its title, or null for any other title. */
export function tagOfRun(title) {
  const match = /^Deploy (v\d+\.\d+\.\d+) \((?:everything|web)\)$/.exec(String(title));
  return match ? match[1] : null;
}

/** What a finished deploy run did about the website: `success`, `failed`, or `none` when it never tried. */
export function webResult(jobs) {
  const conclusion = (name) => jobs.find((job) => job.name === name)?.conclusion ?? "skipped";
  if (conclusion(BUILD_JOB) === "skipped") return "none";
  return conclusion(PROMOTE_JOB) === "success" ? "success" : "failed";
}

/**
 * The release whose website goes with the live iPhone version: the newest
 * release whose mobile/ matches it, so a web-only release cut while the
 * version was in review goes out with it. Null when the version has no tag.
 */
export function pickTarget({ live, tags, sameMobile }) {
  if (typeof live !== "string" || !VERSION.test(live)) return null;
  const liveTag = `v${live}`;
  if (!tags.includes(liveTag)) return null;
  const newestFirst = tags
    .filter((tag) => RELEASE_TAG.test(tag) && compareVersions(tag, liveTag) >= 0)
    .sort((a, b) => compareVersions(b, a));
  return newestFirst.find((tag) => tag === liveTag || sameMobile(liveTag, tag)) ?? liveTag;
}

/**
 * Whether to release a tag's website now. `runs` are the deploy workflow's
 * recent runs as `{ tag, status, web, finishedAt }`, `web` set on the
 * finished runs of the target.
 */
export function decide({ live, deployed, tags, sameMobile, runs, now = Date.now() }) {
  const none = (reason, level = "notice") => ({ action: "none", reason, level });

  if (!live) return none("No iPhone version is live on the App Store.");
  const target = pickTarget({ live, tags, sameMobile });
  if (!target) return none(`The live iPhone version, ${live}, has no release tag.`, "warning");
  if (typeof deployed !== "string" || !VERSION.test(deployed)) {
    return none(
      "Could not read the version production is running, so nothing was released. Use Deploy web now.",
      "warning",
    );
  }
  if (compareVersions(target, deployed) <= 0) {
    return none(`Production runs ${deployed}; the live iPhone version, ${live}, needs nothing newer.`);
  }
  if (runs.some((run) => run.status !== "completed")) {
    return none("A Deploy release run is queued or running. The next check looks again.");
  }

  // One automatic release per tag: after a failure the cause needs a person,
  // and after a success production was moved off it on purpose.
  const tried = runs
    .filter((run) => run.tag === target && run.web && run.web !== "none")
    .sort((a, b) => b.finishedAt - a.finishedAt)[0];
  if (tried?.web === "success") {
    return none(
      `${target} was released already and production now runs ${deployed}. To release it again, use Deploy web now.`,
    );
  }
  if (tried) {
    return none(
      `The website release for ${target} failed. Fix the cause, then use Deploy web now.`,
      now - tried.finishedAt < FAILURE_IS_NEWS_MS ? "error" : "warning",
    );
  }
  return { action: "deploy", tag: target };
}

async function readJson(response, what) {
  // Statuses only: the workflow's log is public.
  if (!response.ok) throw new Error(`${what} answered ${response.status}.`);
  return response.json();
}

async function readLiveVersion({ appId, token }) {
  const response = await fetch(liveVersionsUrl(appId), {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  return liveVersionFrom(await readJson(response, "App Store Connect"));
}

async function readDeployedVersion(appUrl) {
  try {
    const response = await fetch(new URL("/api/version", appUrl), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    const body = await readJson(response, "Production");
    return typeof body?.version === "string" ? body.version : null;
  } catch {
    return null;
  }
}

export function githubClient({ token, repository }) {
  return async (path, init = {}) => {
    const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${init.method ?? "GET"} ${path}.`);
    return response.status === 204 ? null : response.json();
  };
}

/**
 * The deploy workflow's runs, newest first. With `all`, every page: the
 * once-per-tag rule must see a tag's release however many runs came after
 * it. A deleted run is not seen, so deleting one allows its tag again.
 */
export async function listDeployRuns(github, { all }) {
  const runs = [];
  for (let page = 1; ; page += 1) {
    const listed = await github(`/actions/workflows/${DEPLOY_WORKFLOW}/runs?per_page=100&page=${page}`);
    runs.push(...listed.workflow_runs);
    if (!all || listed.workflow_runs.length < 100) return runs;
  }
}

async function deployRuns(github, target) {
  const runs = [];
  for (const run of await listDeployRuns(github, { all: target !== null })) {
    const entry = {
      tag: tagOfRun(run.display_title),
      status: run.status,
      finishedAt: Date.parse(run.updated_at),
      startedAt: Date.parse(run.created_at),
    };
    if (target !== null && entry.tag === target && run.status === "completed") {
      const { jobs } = await github(`/actions/runs/${run.id}/jobs?per_page=100`);
      entry.web = webResult(jobs);
    }
    runs.push(entry);
  }
  return runs;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startWebRelease(github, { tag, ref }) {
  const started = Date.now();
  await github(`/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`, {
    method: "POST",
    body: JSON.stringify({ ref, inputs: { tag, part: "web" } }),
  });
  // GitHub lists a started run a few seconds later. Leaving before it is
  // listed would let the next check start a second one.
  for (let attempt = 0; attempt < 18; attempt += 1) {
    await wait(10_000);
    const runs = await deployRuns(github, null);
    if (runs.some((run) => run.tag === tag && run.startedAt >= started - 60_000)) return;
  }
  throw new Error(`Started the website release for ${tag}, but the run is not listed yet.`);
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

async function main() {
  if (process.env.APP_STORE_GATE !== "on") {
    console.log("::notice::APP_STORE_GATE is not on: a release deploys the website at once, and this check does nothing.");
    return;
  }

  const appId = JSON.parse(readFileSync("mobile/eas.json", "utf8")).submit.production.ios.ascAppId;
  const token = appStoreToken({
    keyId: required("APP_STORE_CONNECT_KEY_ID"),
    issuerId: required("APP_STORE_CONNECT_ISSUER_ID"),
    privateKey: required("APP_STORE_CONNECT_PRIVATE_KEY"),
  });
  const live = await readLiveVersion({ appId, token });
  console.log(`Live iPhone version: ${live ?? "none"}.`);
  if (live && VERSION.test(live) && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `live=${live}\n`);
  }

  const tags = releaseTags();
  const sameMobile = (a, b) => !mobileChanged(a, b);
  const target = pickTarget({ live, tags, sameMobile });
  const deployed = await readDeployedVersion(required("PRODUCTION_APP_URL"));
  console.log(`Production runs: ${deployed ?? "unknown"}.`);

  const github = githubClient({ token: required("GITHUB_TOKEN"), repository: required("GITHUB_REPOSITORY") });
  const runs = await deployRuns(github, target);
  const decision = decide({ live, deployed, tags, sameMobile, runs });

  if (decision.action === "none") {
    console.log(`::${decision.level}::${decision.reason}`);
    if (decision.level === "error") process.exitCode = 1;
    return;
  }
  // The production environment accepts only release tags, so the run starts
  // from the newest one and is told which tag to deploy.
  await startWebRelease(github, { tag: decision.tag, ref: tags[0] });
  console.log(`::notice::Started the website release for ${decision.tag}: iPhone version ${live} is live.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.log(`::error::${error instanceof Error ? error.message : "The check failed."}`);
    process.exitCode = 1;
  });
}
