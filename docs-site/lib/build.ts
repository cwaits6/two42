import { PRODUCTION_DOCS_URL } from './build-info.mjs';

// Set by next.config.mjs at build time.
export const docsVersion = process.env.DOCS_VERSION ?? 'dev';
export const currentMinor = process.env.DOCS_RELEASE_MINOR ?? '';
export const siteUrl = process.env.NEXT_PUBLIC_DOCS_URL ?? PRODUCTION_DOCS_URL;
