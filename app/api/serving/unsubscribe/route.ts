import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { verifyUnsubscribeToken } from "@/lib/serving/unsubscribe";
import { logError } from "@/lib/log";

// One answer for every link that does not work — forged, altered, expired,
// or naming a person who is gone — so the route never says which.
const invalid = () => NextResponse.json({ error: "This link no longer works" }, { status: 400 });

/**
 * Turns off serving emails for the person a signed link names, with no
 * sign-in. It is the List-Unsubscribe address, so a mail app posts here with
 * a body of its own that is never read: the token is taken from the query
 * string only. The page's button posts here too.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const payload = token ? verifyUnsubscribeToken(token) : null;
  if (!payload) return invalid();

  const ids = { profile: payload.p, org: payload.o };
  try {
    const service = await createServiceClient();
    // Both ids are from the HMAC-validated token. A filtered update reports
    // success on zero rows, so the returned row is the proof it happened.
    const { data, error } = await service
      .from("profiles")
      .update({ email_announcements: false })
      .eq("id", payload.p)
      .eq("org_id", payload.o)
      .select("id");
    if (error) {
      logError("Serving unsubscribe failed", error, { route: "/api/serving/unsubscribe", ids });
      return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
    }
    if (!data || data.length === 0) return invalid();
  } catch (err) {
    logError("Serving unsubscribe threw", err, { route: "/api/serving/unsubscribe", ids });
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

/** A mail app that opens the header's address instead of posting lands on the page, which changes nothing. */
export function GET(request: Request) {
  const url = new URL(request.url);
  const page = new URL("/serving/go", url);
  const token = url.searchParams.get("token");
  if (token) page.searchParams.set("token", token);
  return NextResponse.redirect(page, 303);
}
