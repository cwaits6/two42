/**
 * Where an opened link goes: an app screen, the web page in the in-app
 * browser, or on to the router unchanged.
 */
export type LinkTarget = { kind: "app"; path: string } | { kind: "web"; path: string } | { kind: "pass" };

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const URL_PARTS = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/;

const RULES: { pattern: RegExp; to: (m: RegExpExecArray, query: string, fragment: string) => string }[] = [
  { pattern: /^\/join\/family\/([^/]+)$/, to: (m) => `/join/family/${m[1]}` },
  { pattern: /^\/join\/([^/]+)$/, to: (m) => `/join/${m[1]}` },
  { pattern: /^\/setup-account$/, to: (_m, query) => `/setup-account${query}` },
  { pattern: new RegExp(`^/g/(${UUID})/calendar/(${UUID})$`), to: (m, query) => `/g/${m[1]}/calendar/${m[2]}${query}` },
  {
    pattern: new RegExp(`^/g/(${UUID})/announcements$`),
    to: (m, _query, fragment) => {
      const id = new RegExp(`^#(${UUID})$`).exec(fragment)?.[1];
      return id ? `/g/${m[1]}/announcements/${id}` : `/g/${m[1]}/announcements`;
    },
  },
  { pattern: new RegExp(`^/g/(${UUID})/serving/(${UUID})$`), to: (m) => `/serving-link?group=${m[1]}&team=${m[2]}` },
  { pattern: /^\/serving\/go$/, to: (_m, query) => `/serving-link${query}` },
];

const ANY_ID = "........-....-....-....-............";

/**
 * The paths of the Android link filter, repeated from app.config.ts, which
 * can't import from src/. In a pathPattern "." is any one character, so the
 * filter takes more than the rules above do.
 */
export const ANDROID_LINK_PATHS: readonly { path?: string; pathPrefix?: string; pathPattern?: string }[] = [
  { pathPrefix: "/join/" },
  { path: "/setup-account" },
  { pathPattern: `/g/${ANY_ID}/calendar/${ANY_ID}` },
  { pathPattern: `/g/${ANY_ID}/announcements` },
  { pathPattern: `/g/${ANY_ID}/serving/${ANY_ID}` },
  { path: "/serving/go" },
];

/** Whether the Android filter takes this address, whether or not the app has a screen for it. */
export function androidClaims(url: string, webOrigin: string): boolean {
  const parts = URL_PARTS.exec(url);
  const web = URL_PARTS.exec(webOrigin);
  if (!parts || !web || parts[1].toLowerCase() !== "https" || parts[2].toLowerCase() !== web[2].toLowerCase()) return false;
  // Android matches the decoded path.
  const tried = (parts[3] || "/").replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return ANDROID_LINK_PATHS.some(({ path, pathPrefix, pathPattern }) => {
    if (path !== undefined) return tried === path;
    if (pathPrefix !== undefined) return tried.startsWith(pathPrefix);
    return !!pathPattern && pathPattern.length === tried.length && [...pathPattern].every((c, i) => c === "." || c === tried[i]);
  });
}

/**
 * Maps an opened URL. A link on the web app's host that the app has a screen
 * for opens it; any other path on that host opens the web page, so no link
 * lands on a missing screen. The app's own scheme maps the same paths and
 * leaves the rest to the router, which owns its auth return links. Any other
 * URL, such as a development build's, passes through untouched.
 */
export function linkTarget(url: string, webOrigin: string, appSchemes: readonly string[]): LinkTarget {
  const parts = URL_PARTS.exec(url);
  if (!parts) return { kind: "pass" };
  const [, scheme, host, rest, query = "", fragment = ""] = parts;
  const lowerScheme = scheme.toLowerCase();

  let path: string;
  let onWeb: boolean;
  if (lowerScheme === "https" || lowerScheme === "http") {
    const web = URL_PARTS.exec(webOrigin);
    if (!web || web[2].toLowerCase() !== host.toLowerCase()) return { kind: "pass" };
    path = rest || "/";
    onWeb = true;
  } else if (appSchemes.includes(lowerScheme)) {
    path = `/${host}${rest}`;
    onWeb = false;
  } else {
    return { kind: "pass" };
  }

  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  for (const rule of RULES) {
    const match = rule.pattern.exec(trimmed);
    if (match) return { kind: "app", path: rule.to(match, query, fragment) };
  }
  return onWeb ? { kind: "web", path: `${path}${query}${fragment}` } : { kind: "pass" };
}

/** A member screen, which someone signed out reaches only after signing in. */
export function isMemberPath(path: string): boolean {
  return path.startsWith("/g/");
}

/**
 * The team id a signed serving link names, read without checking its
 * signature: only to choose which page to open, never to act. The web checks
 * the signature before the link does anything.
 */
export function servingTokenTeam(token: string): string | null {
  const payload = token.split(".")[0];
  if (!payload || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const json: unknown = JSON.parse(decodeBase64Url(payload));
    const team = json && typeof json === "object" ? (json as { g?: unknown }).g : undefined;
    return typeof team === "string" && new RegExp(`^${UUID}$`).test(team) ? team : null;
  } catch {
    return null;
  }
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Decodes base64url to text; the payload is JSON, so ASCII is all it needs. */
function decodeBase64Url(input: string): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const char of input) {
    value = ((value << 6) | BASE64.indexOf(char)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}
