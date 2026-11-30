// Extracts each older minor release's docs from its release tag into
// content/versions/<vX.Y>/, which the versions collection in lib/versions.ts
// reads. Runs before every `npm run build`.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersionIds, versionId } from '../lib/version-paths.mjs';

const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
// v0.32.0 and earlier have no docs-site.
const FIRST_DOCS = [0, 33];
const CONTENT_PATH = 'docs-site/content/docs';
export const NO_TAGS = 'No older release tags found; building the current docs only.';
export const NO_VERSIONS_WANTED = 'DOCS_MAX_VERSIONS is 0; building the current docs only.';

/**
 * The newest patch tag of each minor release from v0.33 up to, not
 * including, the build's own minor; newest first, capped at `maxVersions`.
 * @param {string[]} tags
 * @param {string} currentVersion the build's package.json version, such as `0.35.0`
 * @param {number | undefined} maxVersions
 * @returns {{ id: string, tag: string }[]}
 */
export function selectVersionTags(tags, currentVersion, maxVersions) {
  const [curMajor, curMinor] = currentVersion.split('.').map(Number);
  const before = (major, minor, [m, n]) => major < m || (major === m && minor < n);
  /** @type {Map<string, { patch: number, tag: string }>} */
  const newest = new Map();
  for (const tag of tags) {
    const match = TAG_RE.exec(tag);
    if (!match) continue;
    const [major, minor, patch] = match.slice(1).map(Number);
    if (before(major, minor, FIRST_DOCS) || !before(major, minor, [curMajor, curMinor])) continue;
    const id = versionId(major, minor);
    const seen = newest.get(id);
    if (!seen || patch > seen.patch) newest.set(id, { patch, tag });
  }
  const sorted = [...newest.entries()]
    .sort(([a], [b]) => compareVersionIds(a, b))
    .map(([id, { tag }]) => ({ id, tag }));
  return maxVersions === undefined ? sorted : sorted.slice(0, maxVersions);
}

// Older releases stay readable on GitHub at their tag, so the live site keeps a rolling window.
export const DEFAULT_MAX_VERSIONS = 25;

/**
 * @param {string | undefined} raw DOCS_MAX_VERSIONS
 * @returns {number}
 */
export function parseMaxVersions(raw) {
  if (raw === undefined || raw.trim() === '') return DEFAULT_MAX_VERSIONS;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`DOCS_MAX_VERSIONS must be a whole number, or unset to keep the newest ${DEFAULT_MAX_VERSIONS}; got "${raw}".`);
  }
  return Number(raw.trim());
}

function listTags(repoRoot) {
  try {
    return execFileSync('git', ['-C', repoRoot, 'tag', '--list', 'v*'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

// git archive rewrites paths relative to its working directory, so it runs
// at the repository root.
function extract(repoRoot, tag, dest) {
  mkdirSync(dest, { recursive: true });
  return new Promise((resolve, reject) => {
    const archive = spawn('git', ['archive', tag, CONTENT_PATH], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'inherit'] });
    const tar = spawn('tar', ['-x', `--strip-components=${CONTENT_PATH.split('/').length}`, '-C', dest], { stdio: ['pipe', 'inherit', 'inherit'] });
    archive.stdout.pipe(tar.stdin);
    const exits = new Map();
    const settle = (name, code) => {
      exits.set(name, code);
      if (exits.size < 2) return;
      const bad = [...exits].filter(([, c]) => c !== 0).map(([n, c]) => `${n} exited ${c}`);
      if (bad.length > 0) reject(new Error(`Could not extract ${CONTENT_PATH} from ${tag}: ${bad.join(', ')}.`));
      else resolve(undefined);
    };
    archive.on('error', reject);
    tar.on('error', reject);
    archive.on('close', (code) => settle('git archive', code));
    tar.on('close', (code) => settle('tar', code));
  });
}

/**
 * @param {{ repoRoot: string, outDir: string, currentVersion: string, maxVersions?: number, log: (line: string) => void }} options
 * @returns {Promise<string[]>} the version ids built
 */
export async function buildVersions({ repoRoot, outDir, currentVersion, maxVersions, log }) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  if (maxVersions === 0) {
    log(NO_VERSIONS_WANTED);
    return [];
  }
  const selected = selectVersionTags(listTags(repoRoot), currentVersion, maxVersions);
  if (selected.length === 0) {
    log(NO_TAGS);
    return [];
  }
  for (const { id, tag } of selected) await extract(repoRoot, tag, join(outDir, id));
  log(`Older release docs: ${selected.map(({ id, tag }) => `${id} (${tag})`).join(', ')}.`);
  return selected.map(({ id }) => id);
}

function repositoryRoot(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const siteDir = fileURLToPath(new URL('..', import.meta.url));
  const outDir = join(siteDir, 'content/versions');
  const maxVersions = parseMaxVersions(process.env.DOCS_MAX_VERSIONS);
  const { version } = JSON.parse(readFileSync(join(siteDir, '../package.json'), 'utf8'));
  const repoRoot = repositoryRoot(siteDir);
  if (!repoRoot) {
    rmSync(outDir, { recursive: true, force: true });
    console.log(NO_TAGS);
  } else {
    await buildVersions({ repoRoot, outDir, currentVersion: version, maxVersions, log: console.log });
  }
}
