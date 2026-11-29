import { pageSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';

/**
 * Frontmatter for an older version's page. A field the current docs require
 * gets a default here, so a page written before it existed still builds, and
 * the freshness check's fields are accepted in any old shape.
 * @param {{ path: string }} ctx the page's path within content/versions
 */
export function versionPageSchema(ctx) {
  const fileName = ctx.path.split('/').at(-1) ?? '';
  return pageSchema.extend({
    title: z.string().default(fileName.replace(/\.mdx?$/, '')),
    sources: z.unknown().optional(),
    contentSources: z.unknown().optional(),
  });
}
