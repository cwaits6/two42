// Copied from lib/events/coverPhoto.ts in the web app; keep the two in step.
/** An event's cover photo: its shapes, its description and what saving a form changes. */

export type CoverShape = "wide" | "card";

/** Width over height. Wide is landscape; Card is upright, like an invitation card. */
export const SHAPE_RATIO: Record<CoverShape, number> = { wide: 16 / 9, card: 5 / 7 };

/** Longer edge of a saved cover photo, in pixels. */
export const COVER_EDGE = 1200;
export const COVER_DESCRIPTION_LIMIT = 300;

export const ADD_COVER = "Add cover photo";
export const CHANGE_COVER = "Change cover photo";
export const REMOVE_COVER = "Remove cover photo";
export const VIEW_COVER = "View cover photo";
export const SHAPE_LABEL = "Shape";
export const SHAPE_CHOICES: { value: CoverShape; label: string }[] = [
  { value: "wide", label: "Wide" },
  { value: "card", label: "Card" },
];
export const COVER_DESCRIPTION_LABEL = "Photo description";
export const COVER_DESCRIPTION_HELP = "Optional. For people who use a screen reader.";
export const COVER_UPLOAD_FAILED = "Couldn't upload the photo. Try again.";
export const COVER_REMOVE_FAILED = "Couldn't remove the photo. Try again.";

/** The shape closer to a picture's own proportions. Compared as ratios of each other, so neither shape is favoured for being wider. */
export function startingShape(width: number, height: number): CoverShape {
  const away = (shape: CoverShape) => Math.abs(Math.log(width / height / SHAPE_RATIO[shape]));
  return away("wide") < away("card") ? "wide" : "card";
}

/** The three columns, which only an event's own row holds. */
export interface CoverColumns {
  cover_photo_url: string | null;
  cover_photo_shape: string | null;
  cover_photo_description: string | null;
}

export interface Cover {
  /** The stored address; the file is private, so it is signed before it is shown. */
  url: string;
  shape: CoverShape;
  description: string | null;
}

/** An event's cover photo. A date of a repeating event that was saved on its own shows its event's, so pass that row for one. */
export function coverOf(row: Partial<CoverColumns> | null | undefined): Cover | null {
  if (!row?.cover_photo_url || !row.cover_photo_shape) return null;
  return {
    url: row.cover_photo_url,
    shape: row.cover_photo_shape === "wide" ? "wide" : "card",
    description: row.cover_photo_description ?? null,
  };
}

/** What a form holds until it is saved. `Picked` is the cropped picture, in whatever form the device uploads. */
export interface CoverDraft<Picked> {
  photo: "none" | "stored" | { picked: Picked; shape: CoverShape };
  description: string;
}

export function coverDraftOf<Picked>(stored: Cover | null): CoverDraft<Picked> {
  return { photo: stored ? "stored" : "none", description: stored?.description ?? "" };
}

export type CoverChange<Picked> =
  | { kind: "none" }
  | { kind: "description"; description: string | null }
  | { kind: "photo"; picked: Picked; shape: CoverShape; description: string | null }
  | { kind: "remove" };

export function coverChange<Picked>(draft: CoverDraft<Picked>, stored: Cover | null): CoverChange<Picked> {
  const description = draft.description.trim() || null;
  if (draft.photo === "none") return stored ? { kind: "remove" } : { kind: "none" };
  if (draft.photo === "stored") {
    return stored && description !== stored.description ? { kind: "description", description } : { kind: "none" };
  }
  return { kind: "photo", picked: draft.photo.picked, shape: draft.photo.shape, description };
}
