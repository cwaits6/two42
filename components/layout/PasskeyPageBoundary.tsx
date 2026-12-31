"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { PASSKEY_PAGES } from "@/lib/security/pageLimits";

/** The address this document was loaded at, whose limits it keeps wherever Next.js moves it. */
const loadedAt = typeof window === "undefined" ? null : window.location.pathname;

/** Whether moving from one address to another needs a new document, since only one of them may use a passkey or each may use it differently. */
export function crossesPasskeyPage(from: string, to: string): boolean {
  return PASSKEY_PAGES[from] !== PASSKEY_PAGES[to];
}

/**
 * Loads a page that may use a passkey in full when a redirect or a link moved
 * there without loading it, and the page after it too: the first would refuse
 * the passkey, and the second would keep the permission.
 */
export function PasskeyPageBoundary() {
  const pathname = usePathname();
  useEffect(() => {
    if (loadedAt !== null && crossesPasskeyPage(loadedAt, pathname)) window.location.reload();
  }, [pathname]);
  return null;
}
