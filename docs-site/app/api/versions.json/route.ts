import { source } from '@/lib/source';
import { versions } from '@/lib/versions';
import { LATEST, splitDocsPath, type VersionPageLists } from '@/lib/version-paths.mjs';

export const dynamic = 'force-static';

/** Every version's page paths, which the version picker reads to open the same page. */
export function GET() {
  const lists: VersionPageLists = {
    [LATEST]: source.getPages().map((page) => splitDocsPath(page.url).rest),
  };
  for (const version of versions) {
    lists[version.id] = version.source.getPages().map((page) => splitDocsPath(page.url).rest);
  }
  return Response.json(lists);
}
