import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { CONTENT_REDIRECTS } from "./lib/groups/contentRedirects";
import { formatVersion } from "./lib/version";

const { version } = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
  version: string;
};

const securityHeaders = [
  // CSP is now generated dynamically per-request in lib/supabase/middleware.ts
  // using a cryptographic nonce instead of unsafe-inline for script-src.
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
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
  },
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
    ];
  },
};

export default nextConfig;
