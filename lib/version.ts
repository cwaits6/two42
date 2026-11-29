export type BuildChannel = "production" | "staging";

/**
 * The version a build shows. Only the deploy workflows set a channel, so any
 * other build (local dev, CI test builds) shows `dev`.
 */
export function formatVersion({
  version,
  channel,
  commit,
}: {
  version: string;
  channel?: string;
  commit?: string;
}): string {
  if (channel === "production") return `v${version}`;
  if (channel === "staging") return commit ? `v${version}+${commit.slice(0, 7)}` : `v${version}`;
  return "dev";
}

// Inlined at build time by next.config.ts: `vercel deploy --prebuilt` ships
// the build's output, and the runtime never sees the workflow's env.
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "dev";
