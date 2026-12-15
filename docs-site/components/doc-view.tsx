import type { ComponentProps, ElementType, ReactNode } from 'react';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { MDXComponents } from 'mdx/types';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { DocsBody, DocsDescription, DocsPage, DocsTitle, EditOnGitHub } from 'fumadocs-ui/layouts/docs/page';
import { Callout } from 'fumadocs-ui/components/callout';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { source } from '@/lib/source';
import { getVersion, versions, type Version } from '@/lib/versions';
import { getMDXComponents } from '@/components/mdx';
import { SiteFooter } from '@/components/site-footer';
import { VersionPicker, type PickerVersion } from '@/components/version-picker';
import { baseOptions } from '@/lib/layout.shared';
import { contentUrl } from '@/lib/shared';
import { currentMinor } from '@/lib/build';
import { bannerText, LATEST, versionHref } from '@/lib/version-paths.mjs';

const pickerVersions: PickerVersion[] = [
  { id: LATEST, title: 'Latest', description: currentMinor },
  ...versions.map((version) => ({ id: version.id, title: version.id })),
];

/** The docs layout, with the tree of the version `segment` names, or the current docs'. */
export function DocsShell({ segment, children }: { segment?: string; children: ReactNode }) {
  const version = segment ? getVersion(segment) : undefined;
  const tree = version ? version.source.getPageTree() : source.getPageTree();
  return (
    <DocsLayout
      tree={tree}
      {...baseOptions()}
      sidebar={versions.length > 0 ? { banner: <VersionPicker versions={pickerVersions} /> } : undefined}
    >
      {children}
    </DocsLayout>
  );
}

type CurrentPage = NonNullable<ReturnType<typeof source.getPage>>;
type VersionPage = NonNullable<ReturnType<Version['source']['getPage']>>;

export type ResolvedDoc =
  | { kind: 'current'; page: CurrentPage }
  | { kind: 'version'; version: Version; page: VersionPage; slug: string[] };

/** `/docs/<segment>/<slug>`: an older version's page when `segment` names one, else a current page. */
export function resolveDoc(segment: string | undefined, slug: string[] = []): ResolvedDoc | undefined {
  const version = segment ? getVersion(segment) : undefined;
  if (version) {
    const page = version.source.getPage(slug);
    return page && { kind: 'version', version, page, slug };
  }
  const page = source.getPage(segment ? [segment, ...slug] : []);
  return page && { kind: 'current', page };
}

/** The current docs' copy of an older page, or their home page when it has none. */
export function currentUrlFor(slug: string[]): string {
  return source.getPage(slug)?.url ?? '/docs';
}

function versionedComponents(id: string, link: (props: ComponentProps<'a'>) => ReactNode): MDXComponents {
  const known: Record<string, ElementType | undefined> = { ...getMDXComponents() };
  function VersionedComponent({
    __name,
    children,
    ...props
  }: { __name: string; children?: ReactNode } & Record<string, unknown>) {
    const Component = known[__name];
    if (!Component) return <div data-missing-component={__name}>{children}</div>;
    if (typeof props.href === 'string') props.href = versionHref(props.href, id);
    return <Component {...props}>{children}</Component>;
  }
  return getMDXComponents({ a: link, VersionedComponent });
}

export async function DocView({ segment, slug }: { segment?: string; slug?: string[] }) {
  const doc = resolveDoc(segment, slug);
  if (!doc) notFound();

  if (doc.kind === 'current') {
    const { page } = doc;
    const { body: MDX, toc } = await page.data.load();
    return (
      <DocsPage toc={toc} full={page.data.full} footer={{ children: <SiteFooter /> }}>
        <DocsTitle>{page.data.title}</DocsTitle>
        <DocsDescription>{page.data.description}</DocsDescription>
        <DocsBody>
          <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
        </DocsBody>
        <EditOnGitHub href={`${contentUrl}/${page.path}`} />
      </DocsPage>
    );
  }

  const { version, page } = doc;
  const { body: MDX, toc } = await page.data.load();
  const RelativeLink = createRelativeLink(version.source, page);
  function VersionLink({ href, ...props }: ComponentProps<'a'>) {
    return <RelativeLink {...props} href={href === undefined ? href : versionHref(href, version.id)} />;
  }
  return (
    <DocsPage toc={toc} full={page.data.full} footer={{ children: <SiteFooter version={version.id} /> }}>
      <Callout type="warn">
        {bannerText(version.id, currentMinor)}{' '}
        <Link href={currentUrlFor(doc.slug)} className="font-medium underline underline-offset-4">
          Open the newest docs
        </Link>
      </Callout>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={versionedComponents(version.id, VersionLink)} />
      </DocsBody>
    </DocsPage>
  );
}
