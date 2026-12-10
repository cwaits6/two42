// The link a serving email carries so a member without an account can stop
// those emails: they have no sign-in to reach the Settings switch with.
// lib/serving/unsubscribe.ts imports this file as well, so the app and the
// edge function mint the same token. It must stay free of imports: Deno needs
// ".ts" specifiers, which the app's TypeScript config refuses.
//
// Token format: base64url(JSON payload) + "." + base64url(HMAC-SHA256), under
// SERVING_LINK_SECRET, the same as a sign-up or cancel link. The `a` field
// keeps the two apart: neither verifier accepts the other's token.

export interface UnsubscribePayload {
  v: 1;
  a: "unsub";
  /** Profile id whose serving emails stop */
  p: string;
  /** That profile's org id; the write filters on both */
  o: string;
  /** Expiry, unix seconds */
  exp: number;
}

/** Long enough that the link in an old email still works: the person has no other way. */
export const UNSUBSCRIBE_TTL_DAYS = 365;

export function unsubscribeExpiry(fromMs: number): number {
  return Math.floor(fromMs / 1000) + UNSUBSCRIBE_TTL_DAYS * 86400;
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

export async function createUnsubscribeToken(
  who: { profileId: string; orgId: string },
  secret: string,
  exp: number,
): Promise<string> {
  const payload: UnsubscribePayload = { v: 1, a: "unsub", p: who.profileId, o: who.orgId, exp };
  const payloadB64 = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${b64url(new Uint8Array(signature))}`;
}

export interface ServingUnsubscribe {
  /** The page the email's link opens. Opening it changes nothing. */
  url: string;
  /** Headers for the mail app's own Unsubscribe, which posts with no sign-in. */
  headers: Record<string, string>;
}

/** `siteUrl` is the canonical host, never a per-org value. */
export function servingUnsubscribeLinks(siteUrl: string, token: string): ServingUnsubscribe {
  const query = `token=${encodeURIComponent(token)}`;
  return {
    url: `${siteUrl}/serving/go?${query}`,
    headers: {
      "List-Unsubscribe": `<${siteUrl}/api/serving/unsubscribe?${query}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/**
 * The link and headers for one recipient, or null when they get neither:
 * someone who can sign in uses Settings, and without the secret no link can
 * be signed. `hasLogin` must be exactly false; unknown counts as an account.
 */
export async function servingUnsubscribeFor(
  who: { profileId: string; orgId: string; hasLogin: boolean | null | undefined },
  opts: { siteUrl: string; secret: string | null | undefined; exp: number },
): Promise<ServingUnsubscribe | null> {
  if (who.hasLogin !== false || !opts.secret) return null;
  return servingUnsubscribeLinks(opts.siteUrl, await createUnsubscribeToken(who, opts.secret, opts.exp));
}
