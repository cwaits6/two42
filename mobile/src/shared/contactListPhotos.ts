// Copied from lib/directory/print/contactListPhotos.ts in the web app; keep the two in step.
// Loads the contact list's photos before it prints. Pure but for the `shrink` it is given, and
// copied to mobile/src/shared/contactListPhotos.ts.
import type { ContactList } from "./contactList";

// A few at a time, so a large group neither waits on each in turn nor opens hundreds of reads at once.
export const PHOTOS_AT_ONCE = 6;

/** The link's photo as a small JPEG data URI; null, or a throw, when it can't be loaded. */
export type ShrinkPhoto = (link: string) => Promise<string | null>;

async function loadEach(links: string[], shrink: ShrinkPhoto, into: Record<string, string>): Promise<void> {
  const queue = [...new Set(links)];
  const worker = async () => {
    for (let link = queue.shift(); link !== undefined; link = queue.shift()) {
      try {
        const photo = await shrink(link);
        if (photo) into[link] = photo;
      } catch {
        // A photo that does not load prints as no photo; the list still prints.
      }
    }
  };
  await Promise.all(Array.from({ length: PHOTOS_AT_ONCE }, worker));
}

/**
 * Every photo the list shows, by its link, once each has loaded or failed. A household photo that
 * fails gives way to each listed person's own photo, loaded in a second pass, as the directory
 * shows a household with no photo.
 */
export async function contactListPhotos(list: ContactList, shrink: ShrinkPhoto): Promise<Record<string, string>> {
  const photos: Record<string, string> = {};
  const own = (links: (string | null)[]) => links.filter((link): link is string => !!link);
  await loadEach(
    list.entries.flatMap((entry) => (entry.householdPhoto ? [entry.householdPhoto] : own(entry.people.map((p) => p.photo)))),
    shrink,
    photos,
  );
  await loadEach(
    list.entries.flatMap((entry) =>
      entry.householdPhoto && !photos[entry.householdPhoto] ? own(entry.people.map((p) => p.photo)) : [],
    ),
    shrink,
    photos,
  );
  return photos;
}
