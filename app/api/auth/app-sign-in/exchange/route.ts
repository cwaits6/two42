import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { codeKey, loginPath, openCode } from "@/lib/auth/appSignIn";
import { consentCookieName, consentCookieOptions } from "@/lib/auth/appSignInCookie";
import { logWarn } from "@/lib/log";
import { hasAuthCookie } from "@/lib/supabase/server";
import type { ExchangeResponse } from "./response";

const NO_STORE = { "Cache-Control": "no-store" };

const json = (body: ExchangeResponse, status = 200) =>
  NextResponse.json<ExchangeResponse>(body, { status, headers: NO_STORE });

/** Every refusal looks the same, so a code's state is never told apart: bad, old, spent or someone else's. */
const refuse = (next: string | null) =>
  json({ error: "This link has expired. Sign in to continue.", login: loginPath(next) }, 400);

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (site === null || site === "same-origin");
}

/**
 * Trades an app sign-in code for this browser's session cookies. A browser is
 * never switched to a member it has not been told about: the first code for
 * a member asks "Continue as …" and only a confirmed one is spent, so a link
 * someone else made for their own account cannot sign a person in as them
 * unnoticed. After that the member's consent cookie lets their codes through.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return refuse(null);
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return refuse(null);

  const body = (await request.json().catch(() => null)) as { code?: unknown; confirm?: unknown } | null;
  const claims = openCode(body?.code, codeKey(secret), Date.now());
  if (!claims) return refuse(null);

  const secure = new URL(request.url).protocol === "https:";
  const consentName = consentCookieName(secure);
  const cookieStore = await cookies();
  // Cookies only: this route never takes a bearer token, which would be the app's, not the browser's.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) =>
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)),
      },
    }
  );
  const remember = () => cookieStore.set(consentName, claims.sub, consentCookieOptions(secure));

  if (hasAuthCookie(cookieStore.getAll())) {
    const { data } = await supabase.auth.getUser();
    if (data.user?.id === claims.sub) {
      remember();
      return json({ next: claims.next });
    }
  }

  const consented = cookieStore.get(consentName)?.value === claims.sub;
  if (!consented && body?.confirm !== true) return json({ confirm: { email: claims.email } });

  const { data, error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: claims.tokenHash });
  if (error || !data.user) {
    logWarn("App sign-in code refused", error, { route: "/api/auth/app-sign-in/exchange", step: "verify_otp" });
    return refuse(claims.next);
  }
  if (data.user.id !== claims.sub) {
    logWarn("App sign-in code was for another account", undefined, { route: "/api/auth/app-sign-in/exchange", step: "verify_otp" });
    await supabase.auth.signOut({ scope: "local" });
    return refuse(claims.next);
  }
  remember();
  return json({ next: claims.next });
}
