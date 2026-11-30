import { readFileSync } from 'node:fs';
import { createMDX } from 'fumadocs-mdx/next';
import { docsUrl, formatVersion, releaseMinor } from './lib/build-info.mjs';

const withMDX = createMDX();

// Pinned so Next does not take the app's lockfile one level up as the
// workspace root and compile the app's files into this site.
const root = import.meta.dirname;

// The docs release with the app, so they show the app's version.
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  reactStrictMode: true,
  turbopack: { root },
  outputFileTracingRoot: root,
  // BUILD_CHANNEL and NEXT_PUBLIC_DOCS_URL come from the release workflow.
  env: {
    DOCS_VERSION: formatVersion(version, process.env.BUILD_CHANNEL),
    DOCS_RELEASE_MINOR: releaseMinor(version),
    NEXT_PUBLIC_DOCS_URL: docsUrl(process.env),
  },
};

export default withMDX(config);
