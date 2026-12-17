import { NextResponse } from "next/server";
import { minimumAppVersions } from "@/lib/appVersion/minimum";

// Asked by every phone app at launch and on return to the foreground, signed
// in or not, so it reads nothing but a file in the build and is never served
// from a cache: a raised minimum has to reach an old app on its next open.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ minimum: minimumAppVersions() }, { headers: { "Cache-Control": "no-store" } });
}
