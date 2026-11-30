import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { docsUrl, formatVersion, releaseMinor, robotsFor, sitemapFor } from '../lib/build-info.mjs';

describe('formatVersion', () => {
  it('shows the release on a production build', () => {
    assert.equal(formatVersion('0.34.0', 'production'), 'v0.34.0');
  });

  it('shows dev on any other build', () => {
    assert.equal(formatVersion('0.34.0', undefined), 'dev');
    assert.equal(formatVersion('0.34.0', 'staging'), 'dev');
  });
});

describe('releaseMinor', () => {
  it('names the minor release', () => {
    assert.equal(releaseMinor('0.34.1'), 'v0.34');
  });
});

describe('docsUrl', () => {
  it('defaults to the production docs', () => {
    assert.equal(docsUrl({}), 'https://docs.two42.io');
    assert.equal(docsUrl({ NEXT_PUBLIC_DOCS_URL: '' }), 'https://docs.two42.io');
  });

  it('drops a trailing slash', () => {
    assert.equal(docsUrl({ NEXT_PUBLIC_DOCS_URL: 'https://docs.two42.dev/' }), 'https://docs.two42.dev');
  });
});

describe('robotsFor', () => {
  it('lets the production docs be crawled and names the sitemap', () => {
    assert.deepEqual(robotsFor('https://docs.two42.io'), {
      rules: { userAgent: '*', allow: '/' },
      sitemap: 'https://docs.two42.io/sitemap.xml',
    });
  });

  it('blocks every path on any other docs URL', () => {
    assert.deepEqual(robotsFor('https://docs.two42.dev'), { rules: { userAgent: '*', disallow: '/' } });
  });
});

describe('sitemapFor', () => {
  it('lists the home page, then every page as an absolute URL, in order', () => {
    assert.deepEqual(sitemapFor('https://docs.two42.io', ['/docs', '/docs/use/calendar']), [
      { url: 'https://docs.two42.io' },
      { url: 'https://docs.two42.io/docs' },
      { url: 'https://docs.two42.io/docs/use/calendar' },
    ]);
  });
});
