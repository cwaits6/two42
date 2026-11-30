import { applyMdxPreset } from 'fumadocs-mdx/config';

/**
 * Routes every component an older version's page uses through
 * `VersionedComponent`, which renders the site's component of that name or,
 * when the site no longer has it, the children alone. Deciding at render, from
 * the real component map, keeps a removed component from failing the build.
 */
export function remarkGuardComponents() {
  /** @param {import('mdast').Root} tree */
  return (tree) => {
    /** @param {any} node */
    const visit = (node) => {
      if (
        (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') &&
        typeof node.name === 'string' &&
        /^[A-Z]/.test(node.name)
      ) {
        node.attributes = [{ type: 'mdxJsxAttribute', name: '__name', value: node.name }, ...node.attributes];
        node.name = 'VersionedComponent';
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}

/**
 * The versions collection's MDX options. A collection's own mdxOptions replace
 * the defaults unless built on the preset, and the guard runs after the
 * preset's plugins so the search index keeps each component's own name.
 */
export const versionMdxOptions = applyMdxPreset({ remarkPlugins: (plugins) => [...plugins, remarkGuardComponents] });
