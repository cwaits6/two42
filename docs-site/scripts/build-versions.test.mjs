import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildVersions, DEFAULT_MAX_VERSIONS, NO_TAGS, NO_VERSIONS_WANTED, parseMaxVersions, selectVersionTags } from './build-versions.mjs';

describe('selectVersionTags', () => {
  const tags = ['v0.31.0', 'v0.32.0', 'v0.33.0', 'v0.33.2', 'v0.33.1', 'v0.34.0', 'v0.35.0', 'v0.35.1'];

  it('keeps the newest patch of each minor from v0.33, newest first', () => {
    assert.deepEqual(selectVersionTags(tags, '0.36.0', undefined), [
      { id: 'v0.35', tag: 'v0.35.1' },
      { id: 'v0.34', tag: 'v0.34.0' },
      { id: 'v0.33', tag: 'v0.33.2' },
    ]);
  });

  it("leaves out the build's own minor, which the working tree supplies", () => {
    assert.deepEqual(
      selectVersionTags(tags, '0.35.1', undefined).map((v) => v.id),
      ['v0.34', 'v0.33'],
    );
  });

  it('lists only releases before an older build, so a rollback shows nothing newer', () => {
    assert.deepEqual(
      selectVersionTags(tags, '0.34.0', undefined).map((v) => v.id),
      ['v0.33'],
    );
  });

  it('honours the cap, newest first', () => {
    assert.deepEqual(
      selectVersionTags(tags, '0.36.0', 1).map((v) => v.id),
      ['v0.35'],
    );
    assert.deepEqual(selectVersionTags(tags, '0.36.0', 0), []);
  });

  it('compares minors as numbers and moves across a major', () => {
    assert.deepEqual(
      selectVersionTags(['v0.33.0', 'v0.9.0', 'v0.100.0', 'v1.0.0', 'v1.2.0'], '1.2.0', undefined).map((v) => v.id),
      ['v1.0', 'v0.100', 'v0.33'],
    );
  });

  it('ignores tags that are not releases', () => {
    assert.deepEqual(selectVersionTags(['v0.34.0-rc.1', 'docs', 'v0.34', '0.34.0'], '0.35.0', undefined), []);
  });

  it('returns nothing when there are no tags', () => {
    assert.deepEqual(selectVersionTags([], '0.35.0', undefined), []);
  });
});

describe('parseMaxVersions', () => {
  it('keeps the newest 25 when unset or empty', () => {
    assert.equal(DEFAULT_MAX_VERSIONS, 25);
    assert.equal(parseMaxVersions(undefined), 25);
    assert.equal(parseMaxVersions(''), 25);
  });

  it('reads a whole number', () => {
    assert.equal(parseMaxVersions('3'), 3);
    assert.equal(parseMaxVersions('0'), 0);
  });

  it('refuses anything else, naming the setting', () => {
    assert.throws(() => parseMaxVersions('x'), /DOCS_MAX_VERSIONS/);
    assert.throws(() => parseMaxVersions('-1'), /DOCS_MAX_VERSIONS/);
  });
});

describe('buildVersions', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'docs-versions-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));

  // An isolated git: no developer config, signing or hooks apply.
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd,
      env: gitEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  function makeRepo(name, releases) {
    const repo = join(tmp, name);
    mkdirSync(join(repo, 'docs-site/content/docs'), { recursive: true });
    git(repo, 'init', '-q');
    for (const tag of releases) {
      writeFileSync(join(repo, 'docs-site/content/docs/index.mdx'), `---\ntitle: Home\n---\n\nDocs at ${tag}\n`);
      git(repo, 'add', '.');
      git(repo, 'commit', '-q', '-m', tag);
      git(repo, 'tag', tag);
    }
    return repo;
  }

  it("extracts each older minor's newest patch from its tag", async () => {
    const repo = makeRepo('tagged', ['v0.33.0', 'v0.33.1', 'v0.34.0', 'v0.35.0']);
    const outDir = join(tmp, 'tagged-out');
    const lines = [];
    const built = await buildVersions({ repoRoot: repo, outDir, currentVersion: '0.35.0', log: (l) => lines.push(l) });
    assert.deepEqual(built, ['v0.34', 'v0.33']);
    assert.deepEqual(readdirSync(outDir).sort(), ['v0.33', 'v0.34']);
    assert.match(readFileSync(join(outDir, 'v0.33/index.mdx'), 'utf8'), /Docs at v0\.33\.1/);
    assert.match(readFileSync(join(outDir, 'v0.34/index.mdx'), 'utf8'), /Docs at v0\.34\.0/);
    assert.equal(lines.length, 1);
  });

  it('removes versions left by an earlier build', async () => {
    const repo = makeRepo('capped', ['v0.33.0', 'v0.34.0']);
    const outDir = join(tmp, 'capped-out');
    mkdirSync(join(outDir, 'v0.20'), { recursive: true });
    await buildVersions({ repoRoot: repo, outDir, currentVersion: '0.35.0', maxVersions: 1, log: () => {} });
    assert.deepEqual(readdirSync(outDir), ['v0.34']);
  });

  it('builds the current docs only, with one line, when there are no tags', async () => {
    const repo = makeRepo('untagged', []);
    const outDir = join(tmp, 'untagged-out');
    const lines = [];
    const built = await buildVersions({ repoRoot: repo, outDir, currentVersion: '0.35.0', log: (l) => lines.push(l) });
    assert.deepEqual(built, []);
    assert.deepEqual(lines, [NO_TAGS]);
    assert.ok(existsSync(outDir));
    assert.deepEqual(readdirSync(outDir), []);
  });

  it('says the cap left nothing, not that tags are missing, when the cap is 0', async () => {
    const repo = makeRepo('zero', ['v0.33.0', 'v0.34.0']);
    const outDir = join(tmp, 'zero-out');
    const lines = [];
    const built = await buildVersions({ repoRoot: repo, outDir, currentVersion: '0.35.0', maxVersions: 0, log: (l) => lines.push(l) });
    assert.deepEqual(built, []);
    assert.deepEqual(lines, [NO_VERSIONS_WANTED]);
    assert.deepEqual(readdirSync(outDir), []);
  });

  it('does the same outside a git repository', async () => {
    const outDir = join(tmp, 'nogit-out');
    const lines = [];
    mkdirSync(join(tmp, 'nogit'));
    await buildVersions({ repoRoot: join(tmp, 'nogit'), outDir, currentVersion: '0.35.0', log: (l) => lines.push(l) });
    assert.deepEqual(lines, [NO_TAGS]);
  });
});
