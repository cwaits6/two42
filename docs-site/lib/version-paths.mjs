export const VERSION_RE = /^v\d+\.\d+$/;

/**
 * `/api/versions.json`: each version's page paths, as `splitDocsPath` `rest` strings.
 * @typedef {Record<string, string[]>} VersionPageLists
 */

/**
 * @param {number} major
 * @param {number | string} minor
 * @returns {string} such as `v0.33`
 */
export function versionId(major, minor) {
  return `v${major}.${minor}`;
}

/** The picker's id for the current docs, which live at `/docs`. */
export const LATEST = 'latest';

/**
 * Newest first, comparing numbers so v0.10 sorts above v0.9.
 * @param {string} a
 * @param {string} b
 */
export function compareVersionIds(a, b) {
  const [aMajor, aMinor] = a.slice(1).split('.').map(Number);
  const [bMajor, bMinor] = b.slice(1).split('.').map(Number);
  return bMajor - aMajor || bMinor - aMinor;
}

/**
 * @param {string} id
 * @returns {string}
 */
export function versionBaseUrl(id) {
  return id === LATEST ? '/docs' : `/docs/${id}`;
}

/**
 * Which version a docs path belongs to, and the page's path within it.
 * @param {string} pathname such as `/docs/v0.33/use/calendar/`
 * @returns {{ id: string, rest: string }} such as `{ id: 'v0.33', rest: '/use/calendar' }`
 */
export function splitDocsPath(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'docs') return { id: LATEST, rest: '' };
  const tail = parts.slice(1);
  if (tail.length > 0 && VERSION_RE.test(tail[0])) {
    return { id: tail[0], rest: tail.slice(1).map((p) => `/${p}`).join('') };
  }
  return { id: LATEST, rest: tail.map((p) => `/${p}`).join('') };
}

/**
 * The same page in another version, or that version's home page when the
 * page did not exist there or its page list has not loaded.
 * @param {string} rest the page's path within its version, `''` for the home page
 * @param {string} id the version to open
 * @param {Set<string> | undefined} pages that version's page paths, as `rest` strings
 */
export function pickerTarget(rest, id, pages) {
  const base = versionBaseUrl(id);
  return pages?.has(rest) ? base + rest : base;
}

/**
 * Keeps an older version's own `/docs/...` links inside that version.
 * @param {string} href
 * @param {string} id
 */
export function versionHref(href, id) {
  if (href !== '/docs' && !href.startsWith('/docs/') && !href.startsWith('/docs#')) return href;
  const path = href.split('#')[0];
  // `/docs/latest/...` is redirected to the current docs, so it must not gain a version prefix.
  if (path === `/docs/${LATEST}` || path.startsWith(`/docs/${LATEST}/`)) return href;
  if (splitDocsPath(path).id !== LATEST) return href;
  return `/docs/${id}${href.slice('/docs'.length)}`;
}

/**
 * @param {string} id the version being read
 * @param {string} newest the current docs' version
 */
export function bannerText(id, newest) {
  return `You're reading the docs for ${id}. The newest is ${newest}.`;
}

/**
 * A current page is canonical at its own address. An older version's page is
 * never indexed, and points search engines at the current docs' copy.
 * @param {{ title?: string, description?: string }} data
 * @param {{ kind: 'current', url: string } | { kind: 'version', currentUrl: string }} where
 */
export function docMetadata({ title, description }, where) {
  if (where.kind === 'current') return { title, description, alternates: { canonical: where.url } };
  return { title, description, robots: 'noindex', alternates: { canonical: where.currentUrl } };
}
