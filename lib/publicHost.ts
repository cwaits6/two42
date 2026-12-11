import { normalizeHost } from "@/lib/org";

const PUBLIC_PAGES = new Set(["/", "/privacy", "/terms"]);

const VERSION_PATH = "/api/version";

// Files the public pages load: icons, images under public/, robots.txt and
// .well-known/security.txt. Named one by one because a route such as
// /api/calendar/feed.ics also ends in an extension and must move.
const PUBLIC_FILE = /\.(?:ico|png|svg|jpe?g|gif|webp|avif|woff2?|txt|webmanifest)$/;

/** True for the pages the public host serves and the files they load. */
export function isPublicPagePath(pathname: string): boolean {
  if (PUBLIC_PAGES.has(pathname)) return true;
  // The public pages ask it too, and a fetch cannot follow a redirect to
  // another host.
  if (pathname === VERSION_PATH) return true;
  if (pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/_next/") || pathname.startsWith("/_vercel/")) return true;
  return PUBLIC_FILE.test(pathname);
}

function parse(url: string): URL | null {
  if (!url) return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/**
 * Where a request on the public host goes instead: the same path and query on
 * the app host. Null when the request stays where it is: no public host is
 * set, it is the app host too, the request is on another host, or the path is
 * a public page. Takes an already-normalized host.
 *
 * This one rule keeps every link sent before the app moved to its own host
 * working, and can be removed once none are left in use.
 */
export function publicHostRedirect(
  host: string,
  pathname: string,
  search: string,
  opts: { siteUrl: string; landingUrl: string }
): string | null {
  const app = parse(opts.siteUrl);
  const pub = parse(opts.landingUrl);
  if (!app || !pub) return null;
  const publicHost = normalizeHost(pub.host);
  if (host !== publicHost || normalizeHost(app.host) === publicHost) return null;
  if (isPublicPagePath(pathname)) return null;
  // Concatenated onto the origin, never resolved against it, so a path such
  // as "//evil.example" stays a path on the app host.
  return `${app.origin}${pathname}${search}`;
}

/**
 * A link from a page the public host also serves to a page only the app host
 * serves. Absolute when a public host is set, so the browser goes straight to
 * the app host instead of through the redirect.
 */
export function appHref(path: string, opts: { siteUrl: string; landingUrl: string }): string {
  const app = parse(opts.siteUrl);
  if (!opts.landingUrl || !app) return path;
  return `${app.origin}${path}`;
}
