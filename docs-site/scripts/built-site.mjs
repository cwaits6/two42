// What the two checks of the built site share: reading `out/` and serving it.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { LATEST } from '../lib/version-paths.mjs';

export const NO_OLDER_VERSION =
  'The build has no older version of the docs, so nothing about one can be checked. Run `git fetch --tags`, then `npm run build`.';

/**
 * @param {string} outDir
 * @returns {import('../lib/version-paths.mjs').VersionPageLists}
 */
export function readPageLists(outDir) {
  const path = join(outDir, 'api/versions.json');
  if (!existsSync(path)) throw new Error(`${path} is missing. Run \`npm run build\` first.`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * @param {import('../lib/version-paths.mjs').VersionPageLists} lists
 * @returns {string[]} the older versions' ids, in the build's order
 */
export function olderVersionIds(lists) {
  return Object.keys(lists).filter((id) => id !== LATEST);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
};

function fileFor(outDir, pathname) {
  const path = join(outDir, normalize(decodeURIComponent(pathname)).replace(/\/+$/, ''));
  if (!path.startsWith(outDir)) return undefined;
  // `/docs/use` is both a folder and `use.html`, so the page is tried first.
  return [`${path}.html`, path, join(path, 'index.html')].find((file) => existsSync(file) && statSync(file).isFile());
}

/**
 * Serves the static export with the host's clean addresses: `/docs/use` is `out/docs/use.html`.
 * @param {string} outDir an absolute path
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export function serveBuiltSite(outDir) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const file = fileFor(outDir, pathname);
    if (!file) {
      res.writeHead(404, { 'content-type': TYPES['.html'] }).end(readFileSync(join(outDir, '404.html')));
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    // Port 0 takes a free port, so two worktrees can run the check at once.
    server.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}
