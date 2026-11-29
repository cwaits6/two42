import { DocsShell } from '@/components/doc-view';

export default async function Layout(props: LayoutProps<'/docs/[segment]'>) {
  const { segment } = await props.params;
  return <DocsShell segment={segment}>{props.children}</DocsShell>;
}
