// Kept apart from appSignIn.ts, whose node:crypto the proxy does not need.

/**
 * Set when a member agrees, in this browser, to be signed in from the app.
 * Its value is their user id, so a later code for that member opens silently
 * and a code made by anyone else still asks. Only browsers the app opened
 * carry it, which is what makes the proxy check each request with the Auth
 * server there: signing out in the app must sign this browser out too.
 */
export function consentCookieName(secure: boolean): string {
  return secure ? "__Host-two42-app-signin" : "two42-app-signin";
}

export const CONSENT_COOKIE_NAMES = [consentCookieName(true), consentCookieName(false)] as const;

export function consentCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60 * 24 * 400,
  };
}
