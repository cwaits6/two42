import { useEffect, useReducer, useSyncExternalStore } from "react";

import { backend, session } from "@/services";

import { PHOTO_LINK_TTL_MS, PHOTO_RETRY_MS, createPhotoLinks } from "./photos";

/** The app's one set of signed photo links, shared by every screen. */
export const photoLinks = createPhotoLinks({
  sign: (stored) => backend.photoLinks(stored),
  ttlMs: PHOTO_LINK_TTL_MS,
  failMs: PHOTO_RETRY_MS,
});

session.subscribe(() => {
  if (session.get().status !== "signedIn") photoLinks.clear();
});

/** The signed link for a stored photo value: undefined while it is signed, null when there is none or it can't be. */
export function usePhotoLinkState(stored: string | null | undefined): string | null | undefined {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // Read through useSyncExternalStore: the React Compiler keeps a plain call's result for as
  // long as `stored` is unchanged, so a link signed after the first render was never seen.
  const known = useSyncExternalStore(photoLinks.subscribe, () => (stored ? photoLinks.cached(stored) : null));
  useEffect(() => {
    if (!stored) return;
    if (known === null) {
      // A failed signing is held for a while; nothing else rerenders this photo when it lapses.
      const wait = photoLinks.expiresIn(stored);
      if (wait === undefined) return;
      const timer = setTimeout(rerender, wait + 1);
      return () => clearTimeout(timer);
    }
    if (known === undefined) void photoLinks.request(stored);
  }, [stored, known]);
  return known;
}

/** The signed link for a stored photo value, or null while it is signed and when it can't be. */
export function usePhotoLink(stored: string | null | undefined): string | null {
  return usePhotoLinkState(stored) ?? null;
}
