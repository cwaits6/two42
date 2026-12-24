import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { memberHeaders } from "@/data/memberHeaders";
import { logWarn } from "@/log";

const ROUTE = "/api/auth/app-sign-in";

export type WebSignInBackend = {
  /** The address that opens `path` on the web signed in as the member, or null to open it plainly. */
  webSignInUrl(path: string): Promise<string | null>;
};

/**
 * Asks the web app for a one-time code that signs the in-app browser in as
 * the signed-in member. The code is never logged: it works only once and for
 * under a minute, but until then it is a sign-in.
 */
export async function requestWebSignIn(client: SupabaseClient, path: string): Promise<string | null> {
  let response: Response;
  let asker: string | undefined;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const access = data.session?.access_token;
    asker = data.session?.user?.id;
    if (!access || !asker) return null;
    response = await fetch(webUrl(ROUTE), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...memberHeaders(access) },
      body: JSON.stringify({ path }),
    });
  } catch (error) {
    logWarn("Web sign-in request failed", error, { route: ROUTE });
    return null;
  }
  if (response.ok) {
    // A sign-in page that fetch followed a redirect to answers 200 too; only a code signs anyone in.
    const body: unknown = await response.json().catch(() => null);
    const code = body && typeof body === "object" ? (body as { code?: unknown }).code : null;
    if (typeof code === "string" && /^[A-Za-z0-9_-]+$/.test(code)) {
      // The code signs in whoever asked; if the phone signed out or changed member meanwhile, open the page plainly.
      const { data } = await client.auth.getSession().catch(() => ({ data: { session: null } }));
      return data.session?.user?.id === asker ? webUrl(`/login?from=app#${code}`) : null;
    }
  }
  logWarn("Web sign-in request refused", { status: response.status }, { route: ROUTE });
  return null;
}

export function createSupabaseWebSignIn(client: SupabaseClient): WebSignInBackend {
  return { webSignInUrl: (path) => requestWebSignIn(client, path) };
}

/** The demo has no web app to sign in to, so its pages open as they are. */
export function createDemoWebSignIn(): WebSignInBackend {
  return { webSignInUrl: async () => null };
}
