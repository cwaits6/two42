import { NextResponse } from "next/server";
import { APP_VERSION } from "@/lib/version";
import { getVersionId } from "@/lib/versionId";

// Asked by every open tab, signed in or not, so it reads nothing but the
// build's own id and version and is never served from a cache. The release
// workflows read the version to tell which release production is running.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ id: getVersionId(), version: APP_VERSION }, { headers: { "Cache-Control": "no-store" } });
}
