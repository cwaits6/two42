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

// https://docs.orama.com/docs/orama-js/supported-languages
const options = { language: 'english' };

const latest = createFromSource(source, options);

export async function GET(_req: Request, ctx: RouteContext<'/api/search/[version]'>) {
  const { version: id } = await ctx.params;
  if (id === LATEST) return latest.staticGET();
  const version = getVersion(id);
  if (!version) return new Response(null, { status: 404 });
  return createFromSource(version.source, options).staticGET();
}
