// Copied from lib/serving/teamNote.ts in the web app; keep the two in step.
import { displayName, hasName } from "./names";

// The note a person wrote when they sent a team's open dates, as the team's
// Serving page shows it. serving_team_note() decides who may read it and when
// it stops showing; this is only its words.

/** One row of serving_team_note(). The sender's name is all null once their account is deleted. */
export interface TeamNoteRow {
  note: string;
  sent_at: string;
  sender_first_name: string | null;
  sender_last_name: string | null;
  sender_preferred_name: string | null;
  sender_suffix: string | null;
}

export interface TeamNote {
  heading: string;
  /** The day it was sent in the church's time zone, "YYYY-MM-DD". */
  sentOn: string;
  /** As written, with its line breaks. */
  note: string;
}

export const TEAM_NOTE_FAILED = "Couldn't load the note to the team. Try again.";

export function teamNoteHeading(row: TeamNoteRow): string {
  const sender = {
    first_name: row.sender_first_name,
    last_name: row.sender_last_name,
    preferred_name: row.sender_preferred_name,
    suffix: row.sender_suffix,
  };
  return hasName(sender) ? `Note from ${displayName(sender)}` : "Note to the team";
}

export function teamNote(row: TeamNoteRow, zone: string): TeamNote {
  const sentOn = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(row.sent_at),
  );
  return { heading: teamNoteHeading(row), sentOn, note: row.note };
}
