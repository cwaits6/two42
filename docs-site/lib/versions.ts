import { loader } from 'fumadocs-core/source';
import { defineDocs } from 'fumadocs-mdx/macro';
import { applyMdxPreset } from 'fumadocs-mdx/config';
import { metaSchema } from 'fumadocs-core/source/schema';
import { remarkGuardComponents } from './remark-guard-components.mjs';
import { versionPageSchema } from './version-schema.mjs';
import { compareVersionIds } from './version-paths.mjs';

// content/versions/<vX.Y>/ is filled by scripts/build-versions.mjs and may be
// empty. Pages load on demand, so older versions add nothing to the current
// docs' bundles.
const versionDocs = defineDocs({
  dir: 'content/versions',
  docs: {
    async: true,
    schema: versionPageSchema,
    // A collection's own mdxOptions replace the defaults unless built on the
    // preset. The guard runs last, so the search index keeps each component's own name.
    mdxOptions: applyMdxPreset({ remarkPlugins: (plugins) => [...plugins, remarkGuardComponents] }),
  },
  meta: { schema: metaSchema },
});

const ids = [...new Set(versionDocs.toFumadocsSource().files.map((file) => file.path.split('/')[0]))].sort(
  compareVersionIds,
);

// Each version gets its own source object: fumadocs-core's update() rewrites
// the source it is handed in place, so one shared source would be emptied.
function versionSource(id: string): ReturnType<typeof versionDocs.toFumadocsSource> {
  const all = versionDocs.toFumadocsSource();
  return {
    ...all,
    files: all.files
      .filter((file) => file.path.startsWith(`${id}/`))
      .map((file) => ({ ...file, path: file.path.slice(id.length + 1) })),
  };
}

export const versions = ids.map((id) => ({
  id,
  source: loader({ baseUrl: `/docs/${id}`, source: versionSource(id) }),
}));

export type Version = (typeof versions)[number];

export function getVersion(id: string): Version | undefined {
  return versions.find((version) => version.id === id);
}
