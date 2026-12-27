import type { CoverShape } from "@/lib/events/coverPhoto";
import { logError } from "@/lib/log";
import { relObjectPath } from "@/lib/storage/paths";
import { uploadImage } from "@/lib/storage/upload";
import type { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

type BrowserClient = ReturnType<typeof createClient>;
type EventUpdate = Database["public"]["Tables"]["events"]["Update"];
export type CoverResult = { ok: true } | { ok: false; code?: string };

/** Where a cover photo is stored: the event itself, never one of its dates. */
interface CoverEvent {
  id: string;
  groupId: string;
}

async function writeCover(
  supabase: BrowserClient,
  event: CoverEvent,
  change: Pick<EventUpdate, "cover_photo_url" | "cover_photo_shape" | "cover_photo_description">,
  /** Set to write only while the event still has this photo. */
  onlyFor?: string,
): Promise<CoverResult> {
  const update = supabase.from("events").update(change).eq("id", event.id).eq("group_id", event.groupId);
  const { data, error } = await (onlyFor ? update.eq("cover_photo_url", onlyFor) : update).select("id");
  // A refused update matches no rows and reports no error.
  if (!error && data.length > 0) return { ok: true };
  logError("Failed to save an event's cover photo", error ?? { code: "no_rows" }, { ids: { event: event.id } });
  return { ok: false, code: error?.code };
}

/**
 * Stores a cropped photo as the event's cover photo. The new file has a name of
 * its own and the event is changed last, so a failure leaves the event with the
 * photo it had. The new file is not deleted after a failed write, which may have
 * been stored with only its reply lost; the nightly job removes it if not.
 */
export async function saveCoverPhoto(
  supabase: BrowserClient,
  event: CoverEvent,
  photo: { picked: File; shape: CoverShape; description: string | null },
): Promise<CoverResult> {
  let url: string;
  try {
    url = await uploadImage(photo.picked, "event", relObjectPath("events", event.id, crypto.randomUUID()));
  } catch (error) {
    logError("Failed to upload an event's cover photo", error, { ids: { event: event.id } });
    return { ok: false };
  }
  const saved = await writeCover(supabase, event, {
    cover_photo_url: url,
    cover_photo_shape: photo.shape,
    cover_photo_description: photo.description,
  });
  if (saved.ok) void cleanUpEventPhotos();
  return saved;
}

/** Saves the words alone, unless another host has changed the photo they are about. */
export function saveCoverDescription(
  supabase: BrowserClient,
  event: CoverEvent,
  photoUrl: string,
  description: string | null,
): Promise<CoverResult> {
  return writeCover(supabase, event, { cover_photo_description: description }, photoUrl);
}

export async function removeCoverPhoto(supabase: BrowserClient, event: CoverEvent): Promise<CoverResult> {
  const removed = await writeCover(supabase, event, {
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
  });
  if (removed.ok) void cleanUpEventPhotos();
  return removed;
}

/** Has the server remove the files events have stopped using. The nightly job does it if this can't. */
export async function cleanUpEventPhotos(): Promise<void> {
  try {
    const response = await fetch("/api/events/photos/clean-up", { method: "POST", keepalive: true });
    if (!response.ok) logError("Event photo clean-up failed", undefined, { ids: { status: response.status } });
  } catch (error) {
    logError("Event photo clean-up got no answer", error);
  }
}
