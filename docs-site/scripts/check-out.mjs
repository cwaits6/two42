// Reads the static export in out/ after `npm run build`. The other checks read
// content/docs, so they cannot see a page the build stopped making.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { formatVersion } from '../lib/build-info.mjs';
import { LATEST, splitDocsPath, versionBaseUrl } from '../lib/version-paths.mjs';
import { NO_OLDER_VERSION, olderVersionIds, readPageLists } from './built-site.mjs';

const SECTIONS = ['/use', '/administer', '/run', '/develop'];
const MAX_SHOWN = 20;
const FOOTER_LINKS = ['https://two42.io/privacy', 'https://two42.io/terms'];

const outDir = resolve('out');
const errors = [];
const lists = readPageLists(outDir);
if (olderVersionIds(lists).length === 0) errors.push(NO_OLDER_VERSION);

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const currentLabel = formatVersion(version, process.env.BUILD_CHANNEL);

function htmlPath(id, rest) {
  return join(outDir, `${versionBaseUrl(id) + rest}.html`);
}

function checkFooter(id, rest) {
  const html = readFileSync(htmlPath(id, rest), 'utf8');
  const address = versionBaseUrl(id) + rest;
  const footer = /<footer[\s>][\s\S]*?<\/footer>/.exec(html)?.[0];
  if (!footer) {
    errors.push(`${address} has no footer.`);
    return;
  }
  const label = id === LATEST ? currentLabel : id;
  // The release deploy greps the built pages for the version in this form.
  if (!footer.includes(`>${label}<`)) errors.push(`The footer of ${address} does not show ${label}.`);
  for (const link of FOOTER_LINKS) {
    if (!footer.includes(`href="${link}"`)) errors.push(`The footer of ${address} has no link to ${link}.`);
  }
}

for (const [id, pages] of Object.entries(lists)) {
  for (const section of SECTIONS) {
    if (!pages.includes(section)) errors.push(`${id} lists no first page for ${versionBaseUrl(id) + section}.`);
  }
  const missing = pages.filter((rest) => !existsSync(htmlPath(id, rest)));
  for (const rest of missing) errors.push(`The build made no page for ${versionBaseUrl(id) + rest}.`);
  for (const rest of pages) if (!missing.includes(rest)) checkFooter(id, rest);

  const indexPath = join(outDir, 'api/search', id);
  if (!existsSync(indexPath)) {
    errors.push(`The build made no search index for ${id}.`);
    continue;
  }
  const records = Object.values(JSON.parse(readFileSync(indexPath, 'utf8')).docs?.docs ?? {});
  if (records.length === 0) errors.push(`The search index for ${id} is empty.`);
  const foreign = new Set(
    records
      .map((record) => record.url)
      .filter((url) => typeof url !== 'string' || !url.startsWith('/docs') || splitDocsPath(url).id !== id),
  );
  for (const url of [...foreign].slice(0, 5)) errors.push(`The search index for ${id} holds ${url}, a page of another version.`);
}

if (errors.length > 0) {
  for (const error of errors.slice(0, MAX_SHOWN)) console.error(error);
  if (errors.length > MAX_SHOWN) console.error(`and ${errors.length - MAX_SHOWN} more.`);
  process.exit(1);
}
const pageCount = Object.values(lists).reduce((sum, pages) => sum + pages.length, 0);
console.log(`Checked ${pageCount} built pages and ${Object.keys(lists).length} search indexes.`);
