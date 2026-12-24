// Copied from lib/events/hostNotes.ts in the web app; keep the two in step.
import { displayName, hasName, type NameParts } from "./names";
import { formatInZone } from "./zone";

/** A note a host sent with a change, a cancel or a restore, as `event_notes()` returns it to someone who was told. */
export interface HostNote extends NameParts {
  id: string;
  note: string;
  told_at: string;
}

export const HOST_NOTES_FAILED = "Couldn't load notes from hosts.";

/** Who wrote it and the day it was sent, above the note. */
export function hostNoteHeading(note: HostNote, zone: string): string {
  const day = formatInZone(note.told_at, zone, { month: "long", day: "numeric" });
  return `Note from ${hasName(note) ? displayName(note) : "a host"}, ${day}:`;
}
