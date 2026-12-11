import { readFileSync } from "node:fs";
import path from "node:path";

// The id lands in Next's build id and in a JSON body, so it is held to a
// shape that needs no escaping in either.
const VERSION_ID = /^[A-Za-z0-9._-]{1,128}$/;

type BuildEnv = Record<string, string | undefined>;

/**
 * The id of the build being made: the first usable value of APP_VERSION_ID,
 * the host's deployment id or commit, the deploy workflows' commit, then the
 * checkout's git SHA. Null when none is usable, which leaves Next to make its
 * own build id.
 */
export function resolveBuildVersionId(env: BuildEnv, gitSha?: string): string | null {
  const candidates = [
    env.APP_VERSION_ID,
    env.VERCEL_DEPLOYMENT_ID,
    env.VERCEL_GIT_COMMIT_SHA,
    env.BUILD_COMMIT,
    gitSha,
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && VERSION_ID.test(value)) return value;
  }
  return null;
}

function readNextBuildId(): string | null {
  try {
    const value = readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
    return VERSION_ID.test(value) ? value : null;
  } catch {
    return null;
  }
}

let nextBuildId: string | null | undefined;

/**
 * The id of the running build, the same for the page and for /api/version:
 * the value next.config.ts inlined, or Next's own build id when the build had
 * nothing to go on. Null when neither can be read, which turns the check off.
 */
export function getVersionId(
  inlined: string | undefined = process.env.NEXT_PUBLIC_APP_VERSION_ID,
  readBuildId: () => string | null = readNextBuildId
): string | null {
  if (inlined) return inlined;
  if (nextBuildId === undefined) nextBuildId = readBuildId();
  return nextBuildId;
}
