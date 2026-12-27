import { Image } from "react-native";

import { ReadError } from "@/data/backend";
import type { CoverPhotoBackend } from "@/data/coverPhoto";
import type { Event } from "@/data/types";
import { COVER_REMOVE_FAILED, COVER_UPLOAD_FAILED, type CoverColumns, type CoverShape } from "@/shared/coverPhoto";
import { failureMessage } from "@/shared/errorCopy";

import { demoEditRefusal } from "./cancelledEvents";
import { DEMO_ORG } from "./photos";

const PICTURES: Record<CoverShape, number> = {
  wide: require("../../assets/demo/cover-wide.jpg"),
  card: require("../../assets/demo/cover-card.jpg"),
};

const stored = (eventId: string, file: string) =>
  `https://demo.invalid/storage/v1/object/public/event-images/${DEMO_ORG}/events/${eventId}/${file}.jpg`;

/** The columns of a demo event that starts with a cover photo, its picture bundled with the app. */
export const demoCover = (eventId: string, shape: CoverShape, description: string | null): CoverColumns => ({
  cover_photo_url: stored(eventId, shape),
  cover_photo_shape: shape,
  cover_photo_description: description,
});

function base64Of(jpeg: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(jpeg)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Cover photos on the demo's own list. `links` gives a picture for each stored value, a saved photo's included. */
export function createDemoCoverPhoto(
  events: Event[],
  zone: string,
): { backend: CoverPhotoBackend; links: (values: readonly string[]) => Map<string, string> } {
  const uploads = new Map<string, string>();
  // An Android build's bundled picture has no file to read bytes from, so a downloaded photo stands for its picture.
  const downloaded = new WeakMap<ArrayBuffer, string>();
  const write = (groupId: string, eventId: string, columns: Partial<CoverColumns>, failed: string, storedUrl?: string) => {
    const at = events.findIndex((e) => e.group_id === groupId && e.id === eventId && !e.series_id);
    if (at < 0 || (storedUrl !== undefined && events[at].cover_photo_url !== storedUrl)) return { ok: false as const, message: failed };
    const refusal = demoEditRefusal(events, events[at], zone);
    if (refusal) return { ok: false as const, message: refusal };
    events[at] = { ...events[at], ...columns };
    return { ok: true as const };
  };
  const linkOf = (value: string) => {
    const shape = /\/event-images\/.*\/(wide|card)\.jpg$/.exec(value)?.[1] as CoverShape | undefined;
    return uploads.get(value) ?? (shape ? Image.resolveAssetSource(PICTURES[shape])?.uri : undefined);
  };
  return {
    backend: {
      async coverFile(storedUrl) {
        const uri = linkOf(storedUrl);
        if (!uri) throw new ReadError("Cover photo download failed");
        const jpeg = new ArrayBuffer(1);
        downloaded.set(jpeg, uri);
        return { uri, jpeg };
      },
      async saveCoverPhoto(_viewer, groupId, eventId, photo, description) {
        const url = stored(eventId, `saved-${uploads.size + 1}`);
        uploads.set(url, downloaded.get(photo.jpeg) ?? `data:image/jpeg;base64,${base64Of(photo.jpeg)}`);
        return write(
          groupId,
          eventId,
          { cover_photo_url: url, cover_photo_shape: photo.shape, cover_photo_description: description },
          COVER_UPLOAD_FAILED,
        );
      },
      async describeCoverPhoto(_viewer, groupId, eventId, storedUrl, description) {
        return write(groupId, eventId, { cover_photo_description: description }, failureMessage("save the event"), storedUrl);
      },
      async removeCoverPhoto(_viewer, groupId, eventId) {
        return write(
          groupId,
          eventId,
          { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null },
          COVER_REMOVE_FAILED,
        );
      },
    },
    links(values) {
      const links = new Map<string, string>();
      for (const value of values) {
        const uri = linkOf(value);
        if (uri) links.set(value, uri);
      }
      return links;
    },
  };
}
