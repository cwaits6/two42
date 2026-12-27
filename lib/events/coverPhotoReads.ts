import { eventRootId } from "@/lib/events/coHosts";
import { coverOf, type Cover, type CoverColumns, type CoverShape } from "@/lib/events/coverPhoto";
import { logError } from "@/lib/log";
import { mintSignedUrls } from "@/lib/storage/read";
import { createClient } from "@/lib/supabase/server";

export const COVER_COLUMNS = "cover_photo_url, cover_photo_shape, cover_photo_description";

/** A cover photo ready to show: `src` is a signed link. */
export interface ShownCover {
  src: string;
  shape: CoverShape;
  description: string | null;
}

/** Signed cover photos by event id; a date saved on its own is under its event's id. */
export type CoversById = Record<string, ShownCover>;

export type CoverRow = CoverColumns & { id: string; series_id: string | null };

/** The cover photos of the events and dates given. A photo that can't be read or signed is left out, never an error on the page. */
export async function getCovers(rows: readonly CoverRow[], groupIds: readonly string[]): Promise<CoversById> {
  const held = new Map<string, Cover | null>();
  for (const row of rows) if (!row.series_id) held.set(row.id, coverOf(row));

  const missing = [...new Set(rows.map(eventRootId))].filter((id) => !held.has(id));
  if (missing.length > 0) {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("events")
      .select(`id, ${COVER_COLUMNS}`)
      .in("id", missing)
      .in("group_id", [...groupIds]);
    if (error) logError("Failed to load the dates' cover photos", error, { ids: { dates: missing.length } });
    for (const row of data ?? []) held.set(row.id, coverOf(row));
  }

  const covers = [...held].flatMap(([id, cover]) => (cover ? [{ id, cover }] : []));
  if (covers.length === 0) return {};
  const links = await mintSignedUrls(covers.map(({ cover }) => cover.url));
  return Object.fromEntries(
    covers.flatMap(({ id, cover }, i) => {
      const src = links[i];
      return src ? [[id, { src, shape: cover.shape, description: cover.description }]] : [];
    }),
  );
}
