import { createFromSource } from 'fumadocs-core/search/server';
import { source } from '@/lib/source';
import { getVersion, versions } from '@/lib/versions';
import { LATEST } from '@/lib/version-paths.mjs';

// One index per version, so the current docs' index holds only the current
// docs. `latest` keeps the route's params non-empty, which a static export needs.
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ version: LATEST }, ...versions.map((version) => ({ version: version.id }))];
}

const latest = createFromSource(source, {
  // https://docs.orama.com/docs/orama-js/supported-languages
  language: 'english',
});

export async function GET(_req: Request, ctx: RouteContext<'/api/search/[version]'>) {
  const { version: id } = await ctx.params;
  if (id === LATEST) return latest.staticGET();
  const version = getVersion(id);
  if (!version) return new Response(null, { status: 404 });
  return createFromSource(version.source, {
    language: 'english',
    async buildIndex(page) {
      const { structuredData } = await page.data.load();
      return {
        id: page.url,
        url: page.url,
        title: page.data.title ?? '',
        description: page.data.description,
        structuredData,
      };
    },
  }).staticGET();
}
