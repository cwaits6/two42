/**
 * A photo as its message carries it: where its encrypted file is stored, the
 * key that opens it, and its size. The key travels only inside the ciphertext.
 */
export type PhotoRef = {
  /** `<org_id>/messages/<conversation_id>/<file id>` in the message-photos bucket. */
  path: string;
  /** The photo's own AES-256-GCM key, base64. */
  key: string;
  w: number;
  h: number;
};

/**
 * What travels inside the ciphertext. Everything a person writes or picks is
 * one of these, so the server can tell none of them apart.
 */
export type Body =
  | { k: "text"; text: string; mentions: string[]; replyTo?: string; photos?: PhotoRef[] }
  | { k: "edit"; target: string; text: string; mentions: string[] }
  | { k: "delete"; target: string }
  | { k: "reaction"; target: string; emoji: string; on: boolean }
  /** The newest message the sender has read. */
  | { k: "seen"; target: string }
  | { k: "typing" }
  /** A chat's name. */
  | { k: "name"; name: string };

/**
 * Whether a body is worth a notification: a new message, which a mention is
 * too. The server is told only this, so an edit, a delete, a reaction, Seen
 * or Typing… never wakes anyone.
 */
export function notifies(body: Body): boolean {
  return body.k === "text";
}

export const TEXT_MAX = 4000;
export const NAME_MAX = 80;
const EMOJI_MAX = 32;
const MENTIONS_MAX = 100;
export const PHOTOS_MAX = 4;
/** The longest edge a sent photo has; a phone shows nothing bigger. */
export const PHOTO_EDGE = 2048;
// Older phones skip neither field: both are optional, so the version stays.
const VERSION = 1;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function encodeBody(body: Body): Uint8Array {
  // Every reader refuses a longer list, so the message would reach nobody.
  const capped = "mentions" in body ? { ...body, mentions: [...new Set(body.mentions)].slice(0, MENTIONS_MAX) } : body;
  return new TextEncoder().encode(JSON.stringify({ v: VERSION, ...capped }));
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() !== "" && value.length <= max ? value : null;
}

const PHOTO_PATH = /^[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const KEY = /^[A-Za-z0-9+/]{43}=$/;

/** Whether `path` is a photo file of this conversation, so a message can't point a reader at another one's files. */
export function isPhotoPath(path: unknown, conversationId?: string): path is string {
  if (typeof path !== "string" || !PHOTO_PATH.test(path)) return false;
  const [org, , conversation, file] = path.split("/");
  return isUuid(org) && isUuid(conversation) && isUuid(file) && (conversationId === undefined || conversation === conversationId);
}

function dimension(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= PHOTO_EDGE;
}

function photos(value: unknown): PhotoRef[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > PHOTOS_MAX) return null;
  const out: PhotoRef[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) return null;
    const p = raw as Record<string, unknown>;
    if (!isPhotoPath(p.path) || typeof p.key !== "string" || !KEY.test(p.key) || !dimension(p.w) || !dimension(p.h)) return null;
    out.push({ path: p.path, key: p.key, w: p.w, h: p.h });
  }
  return out;
}

function mentions(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MENTIONS_MAX || !value.every(isUuid)) return null;
  return [...new Set(value)];
}

/** Null for anything this version doesn't know: a newer phone's message is skipped, never guessed at. */
export function decodeBody(bytes: Uint8Array): Body | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const b = parsed as Record<string, unknown>;
  if (b.v !== VERSION) return null;
  switch (b.k) {
    case "text": {
      const p = photos(b.photos);
      // A message of photos alone has no text.
      const t = p && p.length > 0 && b.text === "" ? "" : text(b.text, TEXT_MAX);
      const m = mentions(b.mentions);
      if (t === null || !m || !p || (b.replyTo !== undefined && !isUuid(b.replyTo))) return null;
      return {
        k: "text",
        text: t,
        mentions: m,
        ...(typeof b.replyTo === "string" && { replyTo: b.replyTo }),
        ...(p.length > 0 && { photos: p }),
      };
    }
    case "edit": {
      const t = text(b.text, TEXT_MAX);
      const m = mentions(b.mentions);
      return t && m && isUuid(b.target) ? { k: "edit", target: b.target, text: t, mentions: m } : null;
    }
    case "delete":
      return isUuid(b.target) ? { k: "delete", target: b.target } : null;
    case "reaction": {
      const emoji = text(b.emoji, EMOJI_MAX);
      return emoji && isUuid(b.target) && typeof b.on === "boolean"
        ? { k: "reaction", target: b.target, emoji, on: b.on }
        : null;
    }
    case "seen":
      return isUuid(b.target) ? { k: "seen", target: b.target } : null;
    case "typing":
      return { k: "typing" };
    case "name": {
      const name = text(b.name, NAME_MAX);
      return name ? { k: "name", name: name.trim() } : null;
    }
    default:
      return null;
  }
}
