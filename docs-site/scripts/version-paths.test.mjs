import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bannerText,
  compareVersionIds,
  docMetadata,
  VERSION_RE,
  pickerTarget,
  splitDocsPath,
  versionHref,
} from '../lib/version-paths.mjs';

describe('splitDocsPath', () => {
  it('reads a current page', () => {
    assert.deepEqual(splitDocsPath('/docs/use/calendar'), { id: 'latest', rest: '/use/calendar' });
    assert.deepEqual(splitDocsPath('/docs'), { id: 'latest', rest: '' });
  });

  it("reads an older version's page and home page", () => {
    assert.deepEqual(splitDocsPath('/docs/v0.33/use/calendar'), { id: 'v0.33', rest: '/use/calendar' });
    assert.deepEqual(splitDocsPath('/docs/v0.33'), { id: 'v0.33', rest: '' });
  });

  it('ignores a trailing slash', () => {
    assert.deepEqual(splitDocsPath('/docs/v0.33/run/'), { id: 'v0.33', rest: '/run' });
  });

  it('treats the landing page as the current docs', () => {
    assert.deepEqual(splitDocsPath('/'), { id: 'latest', rest: '' });
  });
});

describe('pickerTarget', () => {
  const pages = new Set(['', '/use', '/use/calendar']);

  it('opens the same page when the version has it', () => {
    assert.equal(pickerTarget('/use/calendar', 'v0.33', pages), '/docs/v0.33/use/calendar');
    assert.equal(pickerTarget('/use/calendar', 'latest', pages), '/docs/use/calendar');
  });

  it("opens the version's home page when the page did not exist then", () => {
    assert.equal(pickerTarget('/use/dinner-club', 'v0.33', pages), '/docs/v0.33');
    assert.equal(pickerTarget('/use/dinner-club', 'latest', pages), '/docs');
  });

  it('opens the home page while the page lists are loading', () => {
    assert.equal(pickerTarget('/use/calendar', 'v0.33', undefined), '/docs/v0.33');
  });
});

describe('versionHref', () => {
  it("keeps a docs link inside the version, with its #heading", () => {
    assert.equal(versionHref('/docs/run/deploy#staging', 'v0.33'), '/docs/v0.33/run/deploy#staging');
    assert.equal(versionHref('/docs', 'v0.33'), '/docs/v0.33');
  });

  it('leaves a link that already names a version', () => {
    assert.equal(versionHref('/docs/v0.34/run', 'v0.33'), '/docs/v0.34/run');
  });

  it('leaves a link to the current docs through /docs/latest', () => {
    assert.equal(versionHref('/docs/latest/run/deploy', 'v0.33'), '/docs/latest/run/deploy');
    assert.equal(versionHref('/docs/latest#top', 'v0.33'), '/docs/latest#top');
    assert.equal(versionHref('/docs/latest-news', 'v0.33'), '/docs/v0.33/latest-news');
  });

  it('reads the path without its query string', () => {
    assert.equal(versionHref('/docs/latest?print=1', 'v0.33'), '/docs/latest?print=1');
    assert.equal(versionHref('/docs/v0.34?print=1', 'v0.33'), '/docs/v0.34?print=1');
    assert.equal(versionHref('/docs/run?print=1#top', 'v0.33'), '/docs/v0.33/run?print=1#top');
    assert.equal(versionHref('/docs?print=1', 'v0.33'), '/docs/v0.33?print=1');
  });

  it('leaves external, relative and same-page links', () => {
    assert.equal(versionHref('https://two42.io/privacy', 'v0.33'), 'https://two42.io/privacy');
    assert.equal(versionHref('./deploy', 'v0.33'), './deploy');
    assert.equal(versionHref('#staging', 'v0.33'), '#staging');
    assert.equal(versionHref('/docsite', 'v0.33'), '/docsite');
  });
});

describe('compareVersionIds', () => {
  it('sorts newest first by number', () => {
    assert.deepEqual(['v0.9', 'v1.0', 'v0.33', 'v0.10'].sort(compareVersionIds), ['v1.0', 'v0.33', 'v0.10', 'v0.9']);
  });
});

describe('bannerText', () => {
  it('names the version being read and the newest', () => {
    assert.equal(bannerText('v0.33', 'v0.35'), "You're reading the docs for v0.33. The newest is v0.35.");
  });
});

describe('docMetadata', () => {
  const data = { title: 'Deploy', description: 'Ship it.' };

  it('makes a current page canonical at its own address', () => {
    assert.deepEqual(docMetadata(data, { kind: 'current', url: '/docs/run/deploy' }), {
      ...data,
      alternates: { canonical: '/docs/run/deploy' },
    });
  });

  it("keeps an older page out of the index and points it at the current docs' copy", () => {
    assert.deepEqual(docMetadata(data, { kind: 'version', currentUrl: '/docs/run/deploy' }), {
      ...data,
      robots: 'noindex',
      alternates: { canonical: '/docs/run/deploy' },
    });
  });
});

describe('vercel.json', () => {
  it('rewrites version home pages with the same pattern the site uses for version ids', () => {
    const { rewrites } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    const pattern = /^\/docs\/:version\((.+)\)$/.exec(rewrites[0].source)?.[1];
    assert.equal(`^${pattern}$`, VERSION_RE.source);
  });
});
