#!/usr/bin/env node
// Moves the Android build named for a version from Google Play's internal
// testing track to production. Run by .github/workflows/app-store-release.yml,
// and only once the GOOGLE_PLAY_RELEASE variable is on. See scripts/README.md.
import { createSign } from "node:crypto";
import { pathToFileURL } from "node:url";
import { VERSION } from "./tags.mjs";

const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";

const base64url = (value) => Buffer.from(value).toString("base64url");

/** The signed request a service account trades for an access token. */
export function serviceAccountAssertion({ clientEmail, privateKey, now = Date.now() }) {
  const issued = Math.floor(now / 1000);
  const head = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({ iss: clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: issued, exp: issued + 300 }),
  );
  const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(privateKey);
  return `${head}.${claims}.${signature.toString("base64url")}`;
}

// Play names a release "<version code> (<version name>)" unless it was given
// a name of its own, so either form finds the build.
const isNamedFor = (release, version) =>
  release.name === version || String(release.name ?? "").endsWith(`(${version})`);

/**
 * What to do for a version, given the two tracks' releases:
 * `{ action: "promote", versionCodes, name }` or `{ action: "none", reason }`.
 */
export function pickPromotion({ version, internal, production }) {
  if (typeof version !== "string" || !VERSION.test(version)) {
    return { action: "none", reason: "Not a version number." };
  }
  const build = (internal ?? []).find(
    (release) => isNamedFor(release, version) && release.status === "completed" && release.versionCodes?.length,
  );
  if (!build) return { action: "none", reason: `No build for ${version} is in internal testing yet.` };

  const wanted = build.versionCodes.map(Number);
  // A draft on the production track reaches no one, so it does not count.
  const newestInProduction = Math.max(
    0,
    ...(production ?? [])
      .filter((release) => release.status !== "draft")
      .flatMap((release) => release.versionCodes ?? [])
      .map(Number),
  );
  if (wanted.every((code) => code <= newestInProduction)) {
    return { action: "none", reason: `Production already has the build for ${version}, or a newer one.` };
  }
  return { action: "promote", versionCodes: build.versionCodes.map(String), name: build.name };
}

async function call(url, init, what) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  // Statuses only: the workflow's log is public.
  if (!response.ok) throw new Error(`${what} answered ${response.status}.`);
  return response.json();
}

async function main() {
  const version = process.argv[2];
  const packageName = process.env.GOOGLE_PLAY_PACKAGE;
  if (!packageName || !/^[A-Za-z][\w.]*$/.test(packageName)) throw new Error("GOOGLE_PLAY_PACKAGE is not set to a package name.");
  if (!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set.");
  let account;
  try {
    account = JSON.parse(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);
  } catch {
    // The parser's own message quotes part of the key.
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not valid JSON.");
  }

  const { access_token: accessToken } = await call(
    TOKEN_URL,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: serviceAccountAssertion({ clientEmail: account.client_email, privateKey: account.private_key }),
      }),
    },
    "Google sign-in",
  );
  const headers = { authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
  const app = `${API}/${packageName}`;

  // An edit that is never committed changes nothing and expires by itself.
  const edit = await call(`${app}/edits`, { method: "POST", headers }, "Google Play (open edit)");
  const track = (name) => call(`${app}/edits/${edit.id}/tracks/${name}`, { headers }, `Google Play (${name} track)`);
  const [internal, production] = [await track("internal"), await track("production")];

  const decision = pickPromotion({ version, internal: internal.releases, production: production.releases });
  if (decision.action === "none") {
    console.log(`::notice::${decision.reason}`);
    return;
  }
  await call(
    `${app}/edits/${edit.id}/tracks/production`,
    {
      method: "PUT",
      headers,
      body: JSON.stringify({
        track: "production",
        releases: [{ name: decision.name, versionCodes: decision.versionCodes, status: "completed" }],
      }),
    },
    "Google Play (production track)",
  );
  await call(`${app}/edits/${edit.id}:commit`, { method: "POST", headers }, "Google Play (commit)");
  console.log(`::notice::Sent the Android build for ${version} to production. Google reviews it before it is live.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.log(`::error::${error instanceof Error ? error.message : "The Android release failed."}`);
    process.exitCode = 1;
  });
}
