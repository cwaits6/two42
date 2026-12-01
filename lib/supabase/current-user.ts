import { cache } from "react";
import { cookies, headers } from "next/headers";
import { bearerToken, createClient, hasAuthCookie } from "@/lib/supabase/server";

export type CurrentUser = { id: string; email: string | undefined };

// Resolve the authenticated user for a server render, or null when anonymous.
// Skips the auth call entirely when there are no auth cookies and no bearer
// token, so anonymous visitors don't trigger "Invalid Refresh Token" lookups.
//
// getClaims() verifies the JWT locally against the cached signing keys, so a
// session revoked server-side still reads as signed in until the JWT expires;
// route handlers that write keep getUser() for that server-side check. A
// bearer request has no session for getClaims() to read, so its user comes
// from getUser(), which createClient() has already checked the token with.
export const getOptionalUser = cache(async (): Promise<CurrentUser | null> => {
  const cookieStore = await cookies();
  if (!hasAuthCookie(cookieStore.getAll())) {
    if (!bearerToken(await headers())) return null;
    const { data } = await (await createClient()).auth.getUser();
    return data.user ? { id: data.user.id, email: data.user.email } : null;
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  return { id: claims.sub, email: claims.email };
});
