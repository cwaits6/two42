import { NextResponse } from "next/server";
import { getVersionId } from "@/lib/versionId";

// Asked by every open tab, signed in or not, so it reads nothing but the
// build's own id and is never served from a cache.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ id: getVersionId() }, { headers: { "Cache-Control": "no-store" } });
}
