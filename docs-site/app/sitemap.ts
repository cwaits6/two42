import type { MetadataRoute } from 'next';
import { sitemapFor } from '@/lib/build-info.mjs';
import { siteUrl } from '@/lib/build';
import { source } from '@/lib/source';

export const dynamic = 'force-static';

// The current docs only; older versions are never indexed.
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapFor(
    siteUrl,
    source.getPages().map((page) => page.url),
  );
}
