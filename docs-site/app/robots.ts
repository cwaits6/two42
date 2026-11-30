import type { MetadataRoute } from 'next';
import { robotsFor } from '@/lib/build-info.mjs';
import { siteUrl } from '@/lib/build';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  return robotsFor(siteUrl);
}
