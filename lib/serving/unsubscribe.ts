/**
 * The app's side of the link that stops serving emails for a member without
 * an account. Minting lives in the module the edge function shares; verifying
 * happens only here.
 */
import crypto from "crypto";
import { siteConfig } from "@/lib/config";
import { logError } from "@/lib/log";
import {
  servingUnsubscribeFor,
  unsubscribeExpiry,
  type ServingUnsubscribe,
  type UnsubscribePayload,
} from "@/supabase/functions/_shared/serving-unsubscribe";

export type { ServingUnsubscribe, UnsubscribePayload };

/**
 * Returns the payload when the token is authentic and unexpired, else null.
 * Never throws: a missing secret is one more way the link does not work.
 */
export function verifyUnsubscribeToken(token: string): UnsubscribePayload | null {
  const secret = process.env.SERVING_LINK_SECRET;
  if (!secret) return null;

  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sigBuf = Buffer.from(token.slice(dot + 1));
  const expectedBuf = Buffer.from(
    crypto.createHmac("sha256", secret).update(payloadB64).digest("base64url"),
  );
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  let payload: Partial<UnsubscribePayload> | null;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!payload || typeof payload !== "object") return null;
  if (payload.v !== 1 || payload.a !== "unsub") return null;
  if (typeof payload.p !== "string" || !payload.p) return null;
  if (typeof payload.o !== "string" || !payload.o) return null;
  if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return { v: 1, a: "unsub", p: payload.p, o: payload.o, exp: payload.exp };
}

/**
 * The link and headers a serving email to this person carries, or null when
 * it carries neither. `orgId` is the org the caller already holds for the
 * send, the same one its recipient read was filtered on.
 */
export async function servingUnsubscribe(
  person: { id: string; has_login?: boolean | null },
  orgId: string,
): Promise<ServingUnsubscribe | null> {
  // An email never fails for want of the link.
  try {
    return await servingUnsubscribeFor(
      { profileId: person.id, orgId, hasLogin: person.has_login },
      {
        siteUrl: siteConfig.url,
        secret: process.env.SERVING_LINK_SECRET,
        exp: unsubscribeExpiry(Date.now()),
      },
    );
  } catch (err) {
    logError("Serving unsubscribe link could not be signed", err, { ids: { profile: person.id, org: orgId } });
    return null;
  }
}
