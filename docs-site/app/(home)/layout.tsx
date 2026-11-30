import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { SiteFooter } from '@/components/site-footer';

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <HomeLayout {...baseOptions()}>
      {children}
      <div className="mx-auto w-full max-w-4xl px-4 pb-8 sm:px-6 lg:px-8">
        <SiteFooter />
      </div>
    </HomeLayout>
  );
}
