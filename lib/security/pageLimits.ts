// What a page of the website may load, send to and ask the browser for. The
// list, and what it can't prevent, is in docs/security/page-limits.md.
// next.config.ts loads this file, so it imports nothing through "@/".

const LOCAL_HTTP = ["http://127.0.0.1:*", "http://localhost:*"];
const LOCAL_WS = ["ws://127.0.0.1:*", "ws://localhost:*"];

/** The one Supabase project a deployment uses, or null, never a wildcard, when the address is missing or malformed. */
function supabaseOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { origin, protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : null;
  } catch {
    return null;
  }
}

/**
 * One policy for every page. Next moves between pages without loading a new
 * document, so the first page's policy stays in force on the next one: a
 * narrower policy on sign-in would break lesson videos after signing in.
 */
export function contentSecurityPolicy({
  nonce,
  supabaseUrl,
  dev,
}: {
  nonce: string;
  supabaseUrl: string | undefined;
  dev: boolean;
}): string {
  const supabase = supabaseOrigin(supabaseUrl);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // React's development build needs eval to rebuild server stacks.
    "script-src": ["'self'", `'nonce-${nonce}'`, ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": [
      "'self'",
      "data:",
      "blob:",
      "https://img.youtube.com",
      ...(supabase ? [supabase] : []),
      ...(dev ? LOCAL_HTTP : []),
    ],
    // data: is FullCalendar's inline icon font, which its stylesheet loads
    // on every calendar page whether or not an icon is drawn.
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      ...(supabase ? [supabase, supabase.replace(/^http/, "ws")] : []),
      ...(dev ? [...LOCAL_HTTP, ...LOCAL_WS] : []),
    ],
    "frame-src": ["https://www.youtube-nocookie.com"],
    "frame-ancestors": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "worker-src": ["'none'"],
    "manifest-src": ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/**
 * The addresses proxy.ts skips by their ending. A page address can end that
 * way too, such as /join/x.png, and would otherwise render with no policy.
 */
export const ASSET_PATH_SOURCE = "/:path(.*\\.(?:svg|png|jpg|jpeg|gif|webp))";

export const ASSET_PATH_CSP =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const FEATURES = [
  "camera",
  "microphone",
  "geolocation",
  "payment",
  "usb",
  "publickey-credentials-get",
  "publickey-credentials-create",
];

type PasskeyFeature = "publickey-credentials-get" | "publickey-credentials-create";

/**
 * The only addresses that may use a passkey, and for what. The limit belongs
 * to the loaded document, so each is entered and left with a full page load:
 * see "Allow a page to use a passkey" in docs/security/page-limits.md.
 */
export const PASSKEY_PAGES: Readonly<Record<string, PasskeyFeature>> = {
  "/login": "publickey-credentials-get",
  "/add-passkey": "publickey-credentials-create",
  "/settings/passkeys": "publickey-credentials-create",
};

/** What a page may ask the browser for: nothing, but for the one feature given. */
export function permissionsPolicy(allowed?: PasskeyFeature): string {
  return FEATURES.map((feature) => `${feature}=${feature === allowed ? "(self)" : "()"}`).join(", ");
}
