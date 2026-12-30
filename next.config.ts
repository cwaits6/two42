import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { CONTENT_REDIRECTS } from "./lib/groups/contentRedirects";
import { ASSET_PATH_CSP, ASSET_PATH_SOURCE, PASSKEY_PAGES, permissionsPolicy } from "./lib/security/pageLimits";
import { formatVersion } from "./lib/version";
import { resolveBuildVersionId } from "./lib/versionId";

const { version } = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
  version: string;
};

function gitSha(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

// Next loads this file more than once per build, so the id must come out the
// same each time: nothing random or timed. A dev server takes only an explicit
// APP_VERSION_ID, or every commit made while it runs would look like a release.
const versionId = resolveBuildVersionId(
  process.env,
  process.env.NODE_ENV === "development" ? undefined : gitSha()
);

const securityHeaders = [
  // Each page's CSP carries a nonce, so lib/supabase/middleware.ts sets it per request.
  {
    key: "Permissions-Policy",
    value: permissionsPolicy(),
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  // BUILD_CHANNEL and BUILD_COMMIT come from the deploy workflows.
  env: {
    NEXT_PUBLIC_APP_VERSION: formatVersion({
      version,
      channel: process.env.BUILD_CHANNEL,
      commit: process.env.BUILD_COMMIT,
    }),
    NEXT_PUBLIC_APP_VERSION_ID: versionId ?? "",
  },
  // The page and /api/version read one id (lib/versionId.ts). deploymentId is
  // left to the host: set here it would replace the id Vercel routes assets by.
  generateBuildId: () => versionId,
  // On by default, `next dev` appends a managed block to the tracked AGENTS.md
  // whenever it detects a coding agent, dirtying every worktree that runs it.
  agentRules: false,
  // Loaded from node_modules at runtime, not bundled: its per-framework
  // instrumentations dynamically require packages this app does not install
  // (e.g. @nestjs/core), which Turbopack treats as a build error.
  serverExternalPackages: ["@opentelemetry/auto-instrumentations-node"],
  async redirects() {
    return CONTENT_REDIRECTS;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      // The last matching entry wins, so these come after the one for every address.
      ...Object.entries(PASSKEY_PAGES).map(([source, feature]) => ({
        source,
        headers: [{ key: "Permissions-Policy", value: permissionsPolicy(feature) }],
      })),
      {
        source: ASSET_PATH_SOURCE,
        headers: [{ key: "Content-Security-Policy", value: ASSET_PATH_CSP }],
      },
    ];
  },
};

export default nextConfig;
