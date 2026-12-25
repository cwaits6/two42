import { formatServingDate } from "@/lib/serving/dates";
import { TEAM_NOTE_FAILED, type TeamNote as TeamNoteView } from "@/lib/serving/teamNote";

interface TeamNoteProps {
  /** Null when the note could not be read. */
  note: TeamNoteView | null;
  /** Today in the church's time zone, "YYYY-MM-DD" */
  today: string;
}

/** The newest note sent with the team's open dates, whole, above the dates it was sent with. */
export function TeamNote({ note, today }: TeamNoteProps) {
  if (!note) {
    return (
      <p role="status" className="mb-6 rounded-2xl border border-border bg-muted px-5 py-4 text-base text-foreground">
        {TEAM_NOTE_FAILED}
      </p>
    );
  }
  return (
    <section aria-labelledby="team-note-heading" className="mb-6 rounded-2xl border border-border bg-card p-5">
      <h2 id="team-note-heading" className="text-xl font-bold text-foreground">
        {note.heading}
      </h2>
      <p className="mt-1 text-base text-muted-foreground">Sent {formatServingDate(note.sentOn, today)}</p>
      <p className="mt-3 text-base whitespace-pre-wrap break-words text-foreground">{note.note}</p>
    </section>
  );
}
