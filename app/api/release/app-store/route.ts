import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { logError, logInfo, logWarn } from "@/lib/log";

// Apple's "app version status" webhook lands here. A delivery signed with
// the webhook's secret that says a version is now live starts the workflow
// that asks Apple which version that is; nothing in the request names a
// release, so no request can choose what is deployed.
export const dynamic = "force-dynamic";

const CHECK_WORKFLOW = "app-store-release.yml";
const MAX_BODY_BYTES = 64 * 1024;
const SIGNATURE = /^hmacsha256=([0-9a-f]{64})$/i;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const answer = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });

function isSignedByApple(body: string, header: string | null, secret: string): boolean {
  const match = SIGNATURE.exec(header ?? "");
  if (!match) return false;
  const given = Buffer.from(match[1], "hex");
  const expected = createHmac("sha256", secret).update(body, "utf8").digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function isVersionNowLive(body: string): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }
  const data = (payload as { data?: { type?: unknown; attributes?: { newValue?: unknown } } } | null)?.data;
  return data?.type === "appStoreVersionAppVersionStateUpdated" && data.attributes?.newValue === "READY_FOR_DISTRIBUTION";
}

export async function POST(request: Request) {
  const secret = process.env.APP_STORE_WEBHOOK_SECRET;
  const token = process.env.RELEASE_DISPATCH_TOKEN;
  const repository = process.env.RELEASE_DISPATCH_REPOSITORY;
  // Set on production only, so a preview or staging build starts nothing.
  if (!secret || !token || !repository || !REPOSITORY.test(repository)) return answer(503);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return answer(413);
  const body = await request.text();
  if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) return answer(413);

  // Before the body is parsed or anything else is read from it.
  if (!isSignedByApple(body, request.headers.get("x-apple-signature"), secret)) {
    logWarn("App Store webhook refused: not signed with the webhook secret", undefined, { route: "/api/release/app-store" });
    return answer(401);
  }
  // A test delivery, or a version moving to any other state.
  if (!isVersionNowLive(body)) return answer(200);

  try {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/actions/workflows/${CHECK_WORKFLOW}/dispatches`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "x-github-api-version": "2022-11-28",
        },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      logError("App Store webhook: GitHub refused to start the release check", { status: response.status }, { route: "/api/release/app-store" });
      // Not a 2xx, so Apple delivers it again; the scheduled check covers the rest.
      return answer(502);
    }
  } catch (error) {
    logError("App Store webhook: could not reach GitHub", error, { route: "/api/release/app-store" });
    return answer(502);
  }
  logInfo("App Store webhook: started the release check", { route: "/api/release/app-store" });
  return answer(202);
}
