'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useDocsSearch } from 'fumadocs-core/search/client';
import { staticClient } from 'fumadocs-core/search/client/orama-static';
import { useI18n } from 'fumadocs-ui/contexts/i18n';
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from 'fumadocs-ui/components/dialog/search';
import type { SharedProps } from 'fumadocs-ui/contexts/search';
import { splitDocsPath } from '@/lib/version-paths.mjs';

/**
 * Searches only the version being read: each version has its own index, so
 * the current docs' index holds the current docs alone.
 */
export function VersionedSearchDialog(props: SharedProps) {
  const { id } = splitDocsPath(usePathname());
  // Remounting on a version change starts a search against the new index.
  return <VersionSearch key={id} from={`/api/search/${id}`} {...props} />;
}

function VersionSearch({ from, ...props }: SharedProps & { from: string }) {
  const { locale } = useI18n();
  const client = useMemo(() => staticClient({ from, locale }), [from, locale]);
  const search = useDocsSearch({ client });
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}
