// Loads the name cards' photos before they print. Pure but for the `shrink` it is given.
import type { NameCard } from "@/lib/directory/print/nameCards";
import { PHOTOS_AT_ONCE, type ShrinkPhoto } from "@/lib/directory/print/contactListPhotos";

/** Every photo the cards show, by its link, once each has loaded or failed; one that fails is left out. */
export async function nameCardPhotos(cards: readonly NameCard[], shrink: ShrinkPhoto): Promise<Record<string, string>> {
  const photos: Record<string, string> = {};
  const queue = [...new Set(cards.flatMap((card) => (card.photo ? [card.photo] : [])))];
  const worker = async () => {
    for (let link = queue.shift(); link !== undefined; link = queue.shift()) {
      try {
        const photo = await shrink(link);
        if (photo) photos[link] = photo;
      } catch {
        // The card prints with initials.
      }
    }
  };
  await Promise.all(Array.from({ length: PHOTOS_AT_ONCE }, worker));
  return photos;
}
