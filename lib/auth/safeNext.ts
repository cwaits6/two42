export const HOME = "/dashboard";

/**
 * The page to open after signing in, held to this site: canonicalized against
 * a sentinel origin, and only a same-origin, single-leading-slash path is kept.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return HOME;
  try {
    const url = new URL(raw, "http://_");
    if (url.origin === "http://_" && url.pathname.startsWith("/") && !url.pathname.startsWith("//")) {
      return url.pathname + url.search + url.hash;
    }
  } catch {
    // Malformed: Home.
  }
  return HOME;
}
