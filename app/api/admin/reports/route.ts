import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/members/access";
import { loadAdminReports } from "@/lib/reports/adminReports";

// People's reported words and signed photo links: nothing between here and the phone may keep a copy.
const NO_STORE = { "Cache-Control": "private, no-store" };

/** What the web's Reports page shows, for the phone app. Church admins only, as the page is. */
export async function GET() {
  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json(
      { error: gate.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: gate.status, headers: NO_STORE },
    );
  }
  const loaded = await loadAdminReports(gate.supabase, gate.orgId);
  if (!loaded) return NextResponse.json({ error: "Couldn't load reports." }, { status: 500, headers: NO_STORE });
  // The stored address names the photo for good; the app needs only the signed link, which expires.
  const content = loaded.content.map((report) => ({ ...report, photo_url: undefined }));
  return NextResponse.json({ ...loaded, content }, { headers: NO_STORE });
}
