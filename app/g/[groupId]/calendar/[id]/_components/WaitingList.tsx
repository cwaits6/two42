import type { AttendeePerson } from "@/lib/events/attendees";
import type { CountsRow } from "@/lib/events/headCounts";
import { waitingHeading, type WaitingList as Waiting } from "@/lib/events/spots";
import { displayName } from "@/lib/names";
import { PersonAvatar } from "@/components/events/PersonAvatar";

/** The answers waiting for a spot, in order: one line for each, and one for each hidden person on it. */
export function WaitingList({
  list,
  lineOf,
}: {
  list: Waiting<AttendeePerson>;
  /** What an answer brings, on one line; empty for a viewer who isn't told. */
  lineOf: (counts: CountsRow | null) => string;
}) {
  return (
    <section className="mt-5" aria-labelledby="waiting-list" data-testid="waiting-list">
      <h3 id="waiting-list" className="font-sans text-base font-semibold text-foreground">
        {waitingHeading(list.size)}
      </h3>
      {list.entries.length > 0 && (
        <ul tabIndex={0} aria-labelledby="waiting-list" className="-mr-1 mt-2 max-h-72 space-y-3 overflow-y-auto pr-1">
          {list.entries.map(({ key, number, people, counts }) => {
            const line = lineOf(counts);
            return (
              <li key={key} className="flex items-start gap-3">
                <div className="flex shrink-0 -space-x-2">
                  {people.map((p) => (
                    <PersonAvatar key={p.id} id={p.id} person={p} photo={p.avatar_url} />
                  ))}
                </div>
                <div className="min-w-0 flex-1 pt-1.5">
                  <p className="break-words font-sans text-base text-foreground">
                    {number}. {people.map(displayName).join(", ")}
                  </p>
                  {line && <p className="font-sans text-base text-muted-foreground">{line}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
