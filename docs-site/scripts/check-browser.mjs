// Opens the static export in out/ in a browser after `npm run build`, for the
// two rules only a browser can show: search stays in the version being read,
// and the d key leaves the theme alone.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { LATEST, splitDocsPath, versionBaseUrl } from '../lib/version-paths.mjs';
import { NO_OLDER_VERSION, olderVersionIds, readPageLists, serveBuiltSite } from './built-site.mjs';

// A word on a page of every version of the docs.
const QUERY = 'calendar';
const SEARCH_INDEX = '/api/search/';

const outDir = resolve('out');
const [older] = olderVersionIds(readPageLists(outDir));
if (!older) {
  console.error(NO_OLDER_VERSION);
  process.exit(1);
}

/** @param {import('playwright').Page} page */
function recordIndexRequests(page) {
  /** @type {string[]} */
  const requested = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith(SEARCH_INDEX)) requested.push(pathname);
  });
  return requested;
}

/** @param {import('playwright').Page} page */
async function openSearch(page) {
  const input = page.getByRole('dialog').getByRole('combobox');
  // The shortcut does nothing until the page has hydrated, so it is pressed until the dialog opens.
  await assert.doesNotReject(async () => {
    for (let tries = 0; tries < 20 && !(await input.isVisible()); tries += 1) {
      await page.keyboard.press('ControlOrMeta+k');
      await input.waitFor({ timeout: 500 }).catch(() => {});
    }
    await input.waitFor({ timeout: 1000 });
  }, 'The search dialog did not open.');
  return input;
}

/**
 * Searches from the page that is open, then opens the first result.
 * @param {import('playwright').Page} page
 * @param {string[]} requested
 * @param {string} id the version the page belongs to
 */
async function checkSearchStaysIn(page, requested, id) {
  const where = `Search on ${new URL(page.url()).pathname}`;
  requested.length = 0;
  const input = await openSearch(page);
  await input.fill(QUERY);
  const first = page.getByRole('dialog').getByRole('option').first();
  await first.waitFor();
  assert.deepEqual([...new Set(requested)], [SEARCH_INDEX + id], `${where} read another version's index.`);
  const from = page.url();
  await first.click();
  await page.waitForURL((url) => url.href !== from);
  const opened = new URL(page.url()).pathname;
  assert.equal(splitDocsPath(opened).id, id, `${where} opened ${opened}, a page of another version.`);
}

const site = await serveBuiltSite(outDir);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ colorScheme: 'light' });

  const current = await context.newPage();
  const currentRequests = recordIndexRequests(current);
  await current.goto(`${site.url}${versionBaseUrl(LATEST)}/use`);
  await checkSearchStaysIn(current, currentRequests, LATEST);

  const old = await context.newPage();
  const oldRequests = recordIndexRequests(old);
  await old.goto(`${site.url}${versionBaseUrl(older)}/use`);
  await checkSearchStaysIn(old, oldRequests, older);
  // The next search can find the page this one opened, and opening it again would not change the address.
  await old.goBack();
  await old.waitForURL((url) => url.pathname === `${versionBaseUrl(older)}/use`);
  // A move to another version without a page load must change the index too.
  await old.getByRole('link', { name: 'Open the newest docs' }).click();
  await old.waitForURL((url) => splitDocsPath(url.pathname).id === LATEST);
  await checkSearchStaysIn(old, oldRequests, LATEST);

  const themed = await context.newPage();
  await themed.goto(`${site.url}${versionBaseUrl(LATEST)}/use`);
  // An open search dialog proves the page's key handlers are live.
  await openSearch(themed);
  await themed.keyboard.press('Escape');
  await themed.getByRole('dialog').waitFor({ state: 'hidden' });
  const theme = () => themed.evaluate(() => document.documentElement.className);
  const before = await theme();
  await themed.locator('body').press('d');
  await themed.waitForTimeout(500);
  assert.equal(await theme(), before, 'A press of the d key switched the theme.');

  console.log(`Checked search on the current docs and ${older}, and the d key.`);
} finally {
  await browser.close();
  await site.close();
}
