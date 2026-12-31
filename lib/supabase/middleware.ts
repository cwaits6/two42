import { createServerClient } from "@supabase/ssr";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  GROUP_COOKIE,
  LEGACY_GROUP_PREFIXES,
  groupIdFromPath,
  isLegacyGroupPath,
  legacyRedirectTarget,
  resolveActiveGroup,
  type ActiveGroup,
} from "@/lib/groups/active";
import { loadGroupMemberships } from "@/lib/groups/memberships";
import { isExpectedHost, normalizeHost } from "@/lib/org";
import { publicHostRedirect } from "@/lib/publicHost";
import { CONSENT_COOKIE_NAMES } from "@/lib/auth/appSignInCookie";
import { siteConfig } from "@/lib/config";
import { logError, logWarn } from "@/lib/log";
import { isMemberRole } from "@/lib/roles";
import { contentSecurityPolicy } from "@/lib/security/pageLimits";
import { bearerToken, hasAuthCookie } from "@/lib/supabase/server";

const isDev = process.env.NODE_ENV === "development";

const PRAYER_REQUEST_ROUTES = /^\/g\/[^/]+\/prayer\/requests(\/|$)/;

function acceptsBearer(pathname: string): boolean {
  return pathname.startsWith("/api/") || PRAYER_REQUEST_ROUTES.test(pathname);
}

export async function updateSession(request: NextRequest) {
  const rawHost =
    request.headers.get("host") ?? request.headers.get("x-forwarded-host") ?? "";
  const host = normalizeHost(rawHost);
  const hosts = { siteUrl: siteConfig.url, landingUrl: siteConfig.landingUrl };
  if (!isExpectedHost(host, hosts)) {
    // Fail closed: a host this deployment does not serve gets no app
    // response at all. This must be reachable before any route runs.
    return new NextResponse("Not Found", { status: 404 });
  }

  // 308 keeps the method and body, so a form or API call sent to the old
  // host still arrives intact.
  const appTarget = publicHostRedirect(host, request.nextUrl.pathname, request.nextUrl.search, hosts);
  if (appTarget) return NextResponse.redirect(appTarget, 308);

  // Generate a nonce for CSP
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");

  // Create request headers with nonce for downstream RSC access
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const csp = contentSecurityPolicy({ nonce, supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, dev: isDev });
  // Next reads the nonce for its own scripts from the policy on the request;
  // without it the browser blocks them and no page starts.
  requestHeaders.set("Content-Security-Policy", csp);
  // A bearer token is how the phone app signs in to the API and the
  // prayer-request routes; pages render only for a cookie session, so the
  // header is dropped before any other route sees it.
  if (!acceptsBearer(request.nextUrl.pathname)) requestHeaders.delete("authorization");

  let supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Verified locally against the cached signing keys; no Auth server round
  // trip on every request.
  const { data: claimsData } = await supabase.auth.getClaims();
  const sub = claimsData?.claims?.sub;
  let user = sub ? { id: sub } : null;

  // A browser the phone app signed in is checked with the Auth server too, so
  // signing out in the app, which revokes every session, signs it out here at
  // once instead of when its access token lapses.
  const openedByApp = CONSENT_COOKIE_NAMES.some((name) => request.cookies.has(name));
  if (user && openedByApp) {
    // Read before the check: the SDK empties these itself for a revoked session.
    const sessionCookies = request.cookies.getAll().filter((cookie) => hasAuthCookie([cookie]));
    const { error } = await supabase.auth.getUser();
    // Only a rejected session signs out; a 429 or other client error is a
    // passing failure and must not drop a valid session. The SDK reports a
    // revoked session as a missing one, with neither status.
    if (error && (isAuthSessionMissingError(error) || error.status === 401 || error.status === 403)) {
      user = null;
      sessionCookies.forEach(({ name }) => request.cookies.delete(name));
      // A route that verifies the token itself must not receive it on this request either.
      requestHeaders.set("cookie", request.headers.get("cookie") ?? "");
      supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });
      sessionCookies.forEach(({ name }) => supabaseResponse.cookies.set(name, "", { path: "/", maxAge: 0 }));
    } else if (error) {
      logWarn("Middleware: app session check failed", error);
    }
  }

  // getClaims() may refresh the session, in which case setAll() has written the
  // rotated auth cookies onto supabaseResponse. A bare NextResponse.redirect()
  // starts from an empty cookie jar and drops them, so the browser keeps
  // replaying the stale refresh token. Every early return below goes through
  // this helper.
  const redirectTo = (url: URL) => {
    const response = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie);
    });
    return response;
  };

  const pathname = request.nextUrl.pathname;

  // Protected routes - require authentication. Boundary-matched, because
  // "/g" would otherwise swallow any public path starting with the same
  // letters ("/give-thanks"); /join/<token> and /join/family/<token> stay
  // anonymous.
  const protectedPaths = [
    "/g",
    "/dashboard",
    "/calendar",
    "/find-a-group",
    "/messages",
    "/update-password",
    "/add-passkey",
    ...LEGACY_GROUP_PREFIXES,
  ];
  const adminPaths = ["/admin"];
  const atOrUnder = (p: string) => pathname === p || pathname.startsWith(p + "/");

  // /serving/go is the emailed token landing and must stay anonymous.
  const isProtected = !atOrUnder("/serving/go") && protectedPaths.some(atOrUnder);
  const isAdmin = adminPaths.some(atOrUnder);
  const isPlatform = pathname.startsWith("/platform");
  const isLegacy = isLegacyGroupPath(pathname);

  // The phone app reads and posts prayer requests with a bearer token and no cookies;
  // the route verifies the token itself and answers 401 when it fails.
  const isBearerPrayerRequest =
    PRAYER_REQUEST_ROUTES.test(pathname) &&
    !hasAuthCookie(request.cookies.getAll()) &&
    bearerToken(request.headers) !== null;

  if ((isProtected || isAdmin || isPlatform) && !user && !isBearerPrayerRequest) {
    const url = request.nextUrl.clone();
    // The query says which date or answer was opened. `_rsc` is Next's own marker for an in-page load.
    url.searchParams.delete("_rsc");
    const target = pathname + url.search;
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("redirect", target);
    return redirectTo(url);
  }

  // The app's sign-in hand-off works on the sign-in page and must reach it
  // signed in or not: it may sign the browser in as someone else.
  const isAppSignIn = pathname === "/login" && request.nextUrl.searchParams.get("from") === "app";

  // The sign-in forms have nothing for someone already signed in.
  if (user && !isAppSignIn && ["/login", "/forgot-password"].some(atOrUnder)) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return redirectTo(url);
  }

  // Pages a member with unfinished setup can still open: the wizard and the
  // API it calls, the account and token landings (an invite link must not be
  // lost on the way through setup), the offer of a passkey right after signing
  // in, the legal pages, /platform and files.
  const setupExempt =
    [
      "/profile/setup",
      "/api",
      "/setup-account",
      "/update-password",
      "/add-passkey",
      "/join",
      "/link-account",
      "/serving/go",
      "/privacy",
      "/terms",
    ].some(atOrUnder) ||
    isAppSignIn ||
    isPlatform ||
    pathname.startsWith("/_next/") ||
    /\.\w+$/.test(pathname);

  let profile: { role: string; org_id: string; setup_completed: boolean } | null = null;
  if ((isAdmin || isLegacy || !setupExempt) && user) {
    const { data } = await supabase
      .from("profiles")
      .select("role, org_id, setup_completed")
      .eq("id", user.id)
      .single();
    profile = data;
  }

  if (profile && !setupExempt && isMemberRole(profile.role) && !profile.setup_completed) {
    const url = request.nextUrl.clone();
    url.pathname = "/profile/setup";
    url.search = "";
    return redirectTo(url);
  }

  if (isAdmin && user && profile?.role !== "admin") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return redirectTo(url);
  }

  // Legacy unprefixed content routes (old bookmarks, links still in emails)
  // move under the member's active group. The clone keeps the query string.
  if (isLegacy && user) {
    const target = legacyRedirectTarget(pathname);
    if (target) {
      const url = request.nextUrl.clone();
      if (!target.needsGroup) {
        url.pathname = target.path;
        return redirectTo(url);
      }
      let group: ActiveGroup | null = null;
      if (profile && profile.role !== "pending") {
        try {
          const memberships = await loadGroupMemberships(supabase, {
            profileId: user.id,
            orgId: profile.org_id,
          });
          group = resolveActiveGroup({
            cookieGroupId: request.cookies.get(GROUP_COOKIE)?.value,
            memberships,
          });
        } catch (e) {
          // No group can be chosen for the redirect; Home reports the failure.
          logError("Middleware: failed to load group memberships", e);
        }
      }
      url.pathname = group ? target.pathFor(group.id) : "/dashboard";
      if (!group) url.search = "";
      return redirectTo(url);
    }
  }

  // /platform is gated on platform_admins, never profiles.role — an org
  // admin is not a platform operator. Defense in depth only: the layout,
  // pages, and route handlers each repeat this check independently. An RPC
  // error denies (fail closed).
  if (isPlatform && user) {
    const { data: isPlatformAdmin, error } = await supabase.rpc("is_platform_admin");
    if (error || isPlatformAdmin !== true) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      return redirectTo(url);
    }
  }

  // Remember the group the member is in. The value is a preference that the
  // resolver intersects with verified memberships at read time, so an id the
  // member is not in (or a 404'd one) is simply ignored. Written here and
  // nowhere else: server components cannot set cookies.
  const urlGroupId = groupIdFromPath(pathname);
  if (urlGroupId) {
    supabaseResponse.cookies.set(GROUP_COOKIE, urlGroupId, {
      httpOnly: true,
      sameSite: "lax",
      secure: !isDev,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  supabaseResponse.headers.set("Content-Security-Policy", csp);

  return supabaseResponse;
}
