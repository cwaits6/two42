import { versionId } from './version-paths.mjs';

export const PRODUCTION_DOCS_URL = 'https://docs.two42.io';

/**
 * The version the docs show: the release on a production build, which only
 * the release workflow makes, and `dev` on any other.
 * @param {string} version the package.json version
 * @param {string | undefined} channel BUILD_CHANNEL
 * @returns {string}
 */
export function formatVersion(version, channel) {
  return channel === 'production' ? `v${version}` : 'dev';
}

/**
 * @param {string} version such as `0.34.1`
 * @returns {string} such as `v0.34`
 */
export function releaseMinor(version) {
  const [major, minor] = version.split('.');
  return versionId(major, minor);
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function docsUrl(env) {
  return (env.NEXT_PUBLIC_DOCS_URL || PRODUCTION_DOCS_URL).replace(/\/+$/, '');
}

/**
 * Only the production docs are crawled; any other build blocks every path.
 * @param {string} url
 */
export function robotsFor(url) {
  if (url !== PRODUCTION_DOCS_URL) return { rules: { userAgent: '*', disallow: '/' } };
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${url}/sitemap.xml` };
}

/**
 * @param {string} url
 * @param {string[]} pageUrls site-relative, such as `/docs/use`
 */
export function sitemapFor(url, pageUrls) {
  return [{ url }, ...pageUrls.map((page) => ({ url: `${url}${page}` }))];
}
