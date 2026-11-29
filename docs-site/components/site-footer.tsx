import { docsVersion } from '@/lib/build';

const LINKS = [
  { href: 'https://two42.io/privacy', label: 'Privacy' },
  { href: 'https://two42.io/terms', label: 'Terms' },
];

/** `version` is the docs being read, the current release unless an older page passes its own. */
export function SiteFooter({ version = docsVersion }: { version?: string }) {
  return (
    <footer className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-1 border-t pt-4 text-base text-fd-muted-foreground">
      <nav aria-label="Footer" className="flex flex-wrap gap-x-6">
        {LINKS.map((link) => (
          <a
            key={link.label}
            href={link.href}
            className="inline-flex min-h-11 items-center underline-offset-4 hover:text-fd-foreground hover:underline"
          >
            {link.label}
          </a>
        ))}
      </nav>
      <span className="ms-auto text-sm">{version}</span>
    </footer>
  );
}
