import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * The code the phone app hands the in-app browser so a web page opens signed
 * in. It seals a Supabase one-time sign-in token with the member it was made
 * for, the page to open and when it was made; the token never leaves the
 * server, so the only way to spend it is the exchange route, which enforces
 * the age limit. Supabase spends a token once and keeps one per member.
 */

export const CODE_TTL_MS = 60_000;
/** A code dated this far ahead of the server's clock is refused. */
const CLOCK_SKEW_MS = 5_000;
const VERSION = 1;
const AAD = Buffer.from("two42 app sign-in v1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const DEFAULT_APP_PATH = "/dashboard";
/** The sign-in page in the mode that takes an app code after the `#`. */
export const APP_SIGN_IN_PATH = "/login?from=app";
/** Bounds the normalized path, which percent-encoding can make longer than the input. */
const MAX_PATH = 1024;
/** Room for MAX_PATH plus the longest email and the other claims once sealed and encoded. */
const MAX_CODE = 4096;

export type AppSignInClaims = {
  /** The member's auth user id. */
  sub: string;
  email: string;
  /** Supabase's hashed one-time token, spent with verifyOtp. */
  tokenHash: string;
  /** A path on this site, already checked by safeAppPath. */
  next: string;
  /** Milliseconds since the epoch when the code was made. */
  iat: number;
};

type Sealed = { v: number; sub: string; email: string; th: string; next: string; iat: number };

/** Derived, so the code needs no secret of its own; rotating the service key voids codes in flight. */
export function codeKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "two42 app sign-in", 32));
}

export function sealCode(claims: AppSignInClaims, key: Buffer): string {
  const sealed: Sealed = {
    v: VERSION,
    sub: claims.sub,
    email: claims.email,
    th: claims.tokenHash,
    next: claims.next,
    iat: claims.iat,
  };
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(JSON.stringify(sealed), "utf8"), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The claims of a code this server sealed and that is under a minute old; null for anything else. */
export function openCode(code: unknown, key: Buffer, now: number): AppSignInClaims | null {
  if (typeof code !== "string" || code.length > MAX_CODE || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  const raw = Buffer.from(code, "base64url");
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  let sealed: Sealed;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const text = Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
    sealed = JSON.parse(text) as Sealed;
  } catch {
    return null;
  }
  if (
    sealed?.v !== VERSION ||
    !nonEmpty(sealed.sub) ||
    !nonEmpty(sealed.email) ||
    !nonEmpty(sealed.th) ||
    typeof sealed.iat !== "number" ||
    !Number.isFinite(sealed.iat)
  ) {
    return null;
  }
  const age = now - sealed.iat;
  if (age >= CODE_TTL_MS || age < -CLOCK_SKEW_MS) return null;
  return {
    sub: sealed.sub,
    email: sealed.email,
    tokenHash: sealed.th,
    next: safeAppPath(sealed.next),
    iat: sealed.iat,
  };
}

/**
 * A path on this site to open after signing in, or the dashboard. Parsed
 * against a sentinel origin so any absolute or scheme URL resolves elsewhere
 * and is refused; backslashes and control characters are refused before
 * parsing because browsers read `/\host` as another host.
 */
export function safeAppPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > MAX_PATH) return DEFAULT_APP_PATH;
  const control = [...raw].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
  if (!raw.startsWith("/") || raw.includes("\\") || control) {
    return DEFAULT_APP_PATH;
  }
  try {
    const url = new URL(raw, "http://_");
    if (url.origin !== "http://_" || url.pathname.startsWith("//")) return DEFAULT_APP_PATH;
    // Signing in only to land on the sign-in page goes nowhere.
    if (url.pathname === "/login") return DEFAULT_APP_PATH;
    const path = url.pathname + url.search + url.hash;
    return path.length > MAX_PATH ? DEFAULT_APP_PATH : path;
  } catch {
    return DEFAULT_APP_PATH;
  }
}

/** The web sign-in page, returning to `next` once signed in. */
export function loginPath(next: string | null): string {
  return next && next !== DEFAULT_APP_PATH ? `/login?redirect=${encodeURIComponent(next)}` : "/login";
}
