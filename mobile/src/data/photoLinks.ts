import { useEffect, useReducer } from "react";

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

/** The signed link for a stored photo value, or null while it is signed and when it can't be. */
export function usePhotoLink(stored: string | null | undefined): string | null {
  const [tick, rerender] = useReducer((n: number) => n + 1, 0);
  const known = stored ? photoLinks.cached(stored) : null;
  useEffect(() => {
    if (!stored) return;
    if (known === null) {
      // A failed signing is held for a while; nothing else rerenders this photo when it lapses.
      const wait = photoLinks.expiresIn(stored);
      if (wait === undefined) return;
      const timer = setTimeout(rerender, wait + 1);
      return () => clearTimeout(timer);
    }
    if (known !== undefined) return;
    let live = true;
    void photoLinks.request(stored).then(() => {
      if (live) rerender();
    });
    return () => {
      live = false;
    };
  }, [stored, known, tick]);
  return known ?? null;
}
