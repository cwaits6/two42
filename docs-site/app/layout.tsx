import type { Metadata } from 'next';
import { Fraunces, Inter, JetBrains_Mono } from 'next/font/google';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { VersionedSearchDialog } from '@/components/search-dialog';
import { siteUrl } from '@/lib/build';
import './global.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains-mono' });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: 'two42 docs', template: '%s · two42 docs' },
  description: 'How to use, administer, run and develop two42.',
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${jetbrainsMono.variable} font-sans`}
      suppressHydrationWarning
    >
      <body className="flex flex-col min-h-screen">
        <RootProvider theme={{ hotKey: false }} search={{ SearchDialog: VersionedSearchDialog }}>
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
