export const CHECK_INTERVAL_MS = 10 * 60_000;

/** True only when both ids are known and differ; a failed check has no live id. */
export function isNewVersion(loaded: string | null | undefined, live: string | null | undefined): boolean {
  return !!loaded && !!live && loaded !== live;
}

/** The id in an /api/version body, or null for anything else. */
export function liveVersionId(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const id = (body as { id?: unknown }).id;
  return typeof id === "string" && id ? id : null;
}

type ClickLike = {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
};

type AnchorLike = {
  /** The resolved, absolute address, as HTMLAnchorElement.href gives it. */
  href: string;
  target: string;
  download: boolean;
};

/**
 * The address to load in full for a plain click on an in-app link, or null
 * when the click is left alone: another site, a new tab, a download, a
 * modified click, or a jump within the page that is open.
 */
export function fullLoadTarget(click: ClickLike, anchor: AnchorLike, current: string): string | null {
  if (click.defaultPrevented || click.button !== 0) return null;
  if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return null;
  if (anchor.download || (anchor.target && anchor.target !== "_self")) return null;
  let to: URL;
  let from: URL;
  try {
    to = new URL(anchor.href);
    from = new URL(current);
  } catch {
    return null;
  }
  if (to.origin !== from.origin) return null;
  if (to.pathname === from.pathname && to.search === from.search && to.hash) return null;
  return to.href;
}
