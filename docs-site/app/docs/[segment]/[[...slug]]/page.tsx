import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentUrlFor, DocView, resolveDoc } from '@/components/doc-view';
import { source } from '@/lib/source';
import { versions } from '@/lib/versions';
import { docMetadata } from '@/lib/version-paths.mjs';

// /docs/<segment>/... is either a current section (use, run, ...) or an older
// version (v0.33); one route serves both, since Next refuses two dynamic
// siblings.
export const dynamicParams = false;

export default async function Page(props: PageProps<'/docs/[segment]/[[...slug]]'>) {
  const { segment, slug } = await props.params;
  return <DocView segment={segment} slug={slug} />;
}

export function generateStaticParams() {
  const current = source
    .generateParams()
    .filter(({ slug }) => slug.length > 0)
    .map(({ slug }) => ({ segment: slug[0], slug: slug.slice(1) }));
  const older = versions.flatMap((version) =>
    version.source.generateParams().map(({ slug }) => ({ segment: version.id, slug })),
  );
  return [...current, ...older];
}

export async function generateMetadata(props: PageProps<'/docs/[segment]/[[...slug]]'>): Promise<Metadata> {
  const { segment, slug } = await props.params;
  const doc = resolveDoc(segment, slug);
  if (!doc) notFound();
  return docMetadata(
    doc.page.data,
    doc.kind === 'current'
      ? { kind: 'current', url: doc.page.url }
      : { kind: 'version', currentUrl: currentUrlFor(doc.slug) },
  );
}
