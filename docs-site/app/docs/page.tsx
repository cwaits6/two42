import type { Metadata } from 'next';
import { DocsShell, DocView } from '@/components/doc-view';
import { source } from '@/lib/source';

export default function Page() {
  return (
    <DocsShell>
      <DocView />
    </DocsShell>
  );
}

export function generateMetadata(): Metadata {
  const page = source.getPage([]);
  return { title: page?.data.title, description: page?.data.description, alternates: { canonical: '/docs' } };
}
