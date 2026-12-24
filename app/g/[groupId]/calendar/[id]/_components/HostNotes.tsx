import { HOST_NOTES_FAILED, hostNoteHeading, type HostNote } from "@/lib/events/hostNotes";
import { RetryLink } from "./RetryLink";

/** What hosts wrote to the viewer about this event, newest first. Null `notes` couldn't be read. */
export function HostNotes({ notes, timeZone }: { notes: HostNote[] | null; timeZone: string }) {
  // Everyone who opens the page sees this, so it says nothing of whether there is a note.
  if (!notes) {
    return (
      <p role="alert" className="mt-5 text-lg text-foreground">
        {HOST_NOTES_FAILED} <RetryLink />
      </p>
    );
  }
  if (notes.length === 0) return null;
  return (
    <div className="mt-5 space-y-3">
      {notes.map((note) => (
        <section key={note.id} aria-labelledby={`note-${note.id}`} className="rounded-2xl border border-border bg-card p-5">
          <h2 id={`note-${note.id}`} className="break-words text-base font-semibold text-foreground">
            {hostNoteHeading(note, timeZone)}
          </h2>
          <p className="mt-1 break-words whitespace-pre-line text-lg leading-relaxed text-foreground">{note.note}</p>
        </section>
      ))}
    </div>
  );
}
