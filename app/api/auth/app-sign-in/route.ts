import { NextResponse } from "next/server";
import { codeKey, safeAppPath, sealCode } from "@/lib/auth/appSignIn";
import { logError } from "@/lib/log";
import { createServiceClient, verifiedBearerUser } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" };

const json = (body: Record<string, string>, status: number) =>
  NextResponse.json(body, { status, headers: NO_STORE });

/**
 * Makes a code that signs the phone app's member in to the in-app browser.
 * Only the app's access token, checked with the Auth server, says who that is:
 * cookies are never read, so a web page cannot make a code for its visitor.
 */
export async function POST(request: Request) {
  const bearer = await verifiedBearerUser(request.headers);
  if (!bearer?.user.email) return json({ error: "Unauthorized" }, 401);

  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return json({ error: "Unavailable" }, 503);

  const body = (await request.json().catch(() => null)) as { path?: unknown } | null;
  const next = safeAppPath(body?.path);

  const service = await createServiceClient();
  const { data, error } = await service.auth.admin.generateLink({
    type: "magiclink",
    email: bearer.user.email,
  });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash || data.user?.id !== bearer.user.id) {
    logError("App sign-in code could not be made", error ?? { code: "user_mismatch" }, {
      route: "/api/auth/app-sign-in",
      step: "generate_link",
    });
    return json({ error: "Could not sign you in on the web." }, 500);
  }

  const code = sealCode(
    { sub: bearer.user.id, email: bearer.user.email, tokenHash, next, iat: Date.now() },
    codeKey(secret)
  );
  return json({ code }, 200);
}
