import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { logWarn } from "@/lib/log";
import { CANCELLED_EVENTS_HEADER, READS_CANCELLED_EVENTS } from "@/lib/supabase/cancelledEventsHeader";

type NamedCookie = { name: string };

export function hasAuthCookie(all: NamedCookie[]): boolean {
  // A session cookie, possibly chunked (`.0`, `.1`); not the PKCE `-code-verifier`.
  return all.some((c) => /-auth-token(\.\d+)?$/.test(c.name));
}

export function bearerToken(requestHeaders: Pick<Headers, "get">): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(requestHeaders.get("authorization") ?? "");
  return match ? match[1] : null;
}

const noCookies = { getAll: () => [], setAll: () => undefined };

/**
 * A request from the phone app carries the member's Supabase access token as
 * `Authorization: Bearer`. Only a token the Auth server accepts is forwarded:
 * an unknown, expired or signed-out one reads as an anonymous request, so the
 * route's own sign-in check answers 401. So does a token that could not be
 * checked because the Auth server failed, which is logged.
 */
async function verifiedBearer(): Promise<string | null> {
  return (await verifiedBearerUser(await headers()))?.token ?? null;
}

/** The bearer token on a request and the user the Auth server says it belongs to; null as in verifiedBearer. */
export async function verifiedBearerUser(
  requestHeaders: Pick<Headers, "get">
): Promise<{ token: string; user: { id: string; email?: string } } | null> {
  const token = bearerToken(requestHeaders);
  if (!token) return null;
  const { data, error } = await createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: noCookies }
  ).auth.getUser(token);
  const rejected = typeof error?.status === "number" && error.status >= 400 && error.status < 500;
  if (error && !rejected) {
    logWarn("bearer token check failed", error);
  }
  return !error && data.user ? { token, user: data.user } : null;
}

/**
 * The web app shows cancelled events. A phone app does only when it says so, so
 * an installed version that doesn't know them is not handed one through a route.
 */
async function cancelledEventsHeaders(fromPhone: boolean): Promise<Record<string, string>> {
  if (!fromPhone) return READS_CANCELLED_EVENTS;
  return (await headers()).get(CANCELLED_EVENTS_HEADER) === "1" ? READS_CANCELLED_EVENTS : {};
}

/**
 * The request client: the signed-in member's cookies, or, on a request with
 * no auth cookies, a verified bearer token. Cookies win when both are sent.
 */
export async function createClient() {
  const cookieStore = await cookies();
  const bearer = hasAuthCookie(cookieStore.getAll()) ? null : await verifiedBearer();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: {
        headers: {
          ...(await cancelledEventsHeaders(!!bearer)),
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  );
}

export async function createServiceClient() {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!
  );
}
