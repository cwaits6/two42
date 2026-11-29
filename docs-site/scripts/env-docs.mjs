import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const ENV_EXAMPLE = '.env.example';
export const ENV_PAGE = 'docs-site/content/docs/run/environment.mdx';

// Commented-out lines count: they are the optional variables, and those are the
// ones most easily left out of the docs.
export function envNames(envText) {
  const names = new Set();
  for (const line of envText.split('\n')) {
    const match = /^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match) names.add(match[1]);
  }
  return [...names].sort();
}

// A name counts as documented only in code formatting, so a word in prose
// that happens to match a variable name doesn't hide a missing row.
export function missingFromPage(envText, pageText) {
  return envNames(envText).filter((name) => !pageText.includes(`\`${name}\``));
}

export function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}
