'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { SidebarTabsDropdown } from 'fumadocs-ui/components/sidebar/tabs/dropdown';
import type { LayoutTab } from 'fumadocs-ui/layouts/shared';
import { pickerTarget, splitDocsPath, type VersionPageLists } from '@/lib/version-paths.mjs';

export interface PickerVersion {
  id: string;
  title: string;
  description?: string;
}

type PageLists = Record<string, Set<string>>;

// One file lists every version's pages, so no page carries them all. Until it
// arrives each option opens that version's home page.
let pageLists: Promise<PageLists> | undefined;

async function fetchPageLists(): Promise<PageLists> {
  const res = await fetch('/api/versions.json');
  if (!res.ok) throw new Error('The version page lists did not load.');
  const lists: VersionPageLists = await res.json();
  return Object.fromEntries(Object.entries(lists).map(([id, pages]) => [id, new Set(pages)]));
}

function loadPageLists(): Promise<PageLists> {
  // A failed fetch is retried on the next open.
  pageLists ??= fetchPageLists().catch((): PageLists => {
    pageLists = undefined;
    return {};
  });
  return pageLists;
}

export function VersionPicker({ versions }: { versions: PickerVersion[] }) {
  const pathname = usePathname();
  const [lists, setLists] = useState<PageLists>({});
  const { id: active, rest } = splitDocsPath(pathname);

  const load = () => {
    void loadPageLists().then(setLists);
  };
  useEffect(() => {
    if (pageLists) load();
  }, []);

  const options: LayoutTab[] = versions.map((version) => ({
    url: pickerTarget(rest, version.id, lists[version.id]),
    title: version.title,
    description: version.description,
    urls: new Set(version.id === active ? [pathname] : []),
  }));

  return <SidebarTabsDropdown options={options} onPointerEnter={load} onFocus={load} onPointerDown={load} />;
}
