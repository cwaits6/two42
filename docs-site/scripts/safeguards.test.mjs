import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '@mdx-js/mdx';
import { applyMdxPreset } from 'fumadocs-mdx/config';
import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import { versionMdxOptions } from '../lib/remark-guard-components.mjs';
import { versionPageSchema } from '../lib/version-schema.mjs';

const fixture = readFileSync(new URL('./fixtures/old-version/use/old-page.mdx', import.meta.url), 'utf8');
const { content, data } = frontmatter(fixture);

describe('an older page that uses a component the site no longer has', () => {
  it("routes every component through VersionedComponent with the versions collection's options", async () => {
    const code = String(await compile(content, await versionMdxOptions('runtime')));
    assert.match(code, /VersionedComponent/);
    assert.match(code, /__name: "Removed"/);
    assert.match(code, /__name: "Callout"/);
    assert.doesNotMatch(code, /_components\.Removed\b|\bRemoved\b(?!")/);
  });

  it('indexes its text for search the way the current docs index theirs', async () => {
    const structuredData = async (options) =>
      /structuredData = (\{.*?\});/s.exec(String(await compile(content, options)))?.[1];
    const older = await structuredData(await versionMdxOptions('runtime'));
    assert.match(older ?? '', /Kept text from a removed component/);
    assert.equal(older, await structuredData(await applyMdxPreset()('runtime')));
  });
});

describe('an older page missing a field the current docs require', () => {
  it('takes its title from the file name', () => {
    const page = versionPageSchema({ path: 'v0.33/use/old-page.mdx' }).parse(data);
    assert.equal(page.title, 'old-page');
  });

  it('accepts the freshness fields in any shape', () => {
    const page = versionPageSchema({ path: 'v0.33/use/old-page.mdx' }).parse({ ...data, sources: 'lib/x.ts' });
    assert.equal(page.sources, 'lib/x.ts');
  });
});
