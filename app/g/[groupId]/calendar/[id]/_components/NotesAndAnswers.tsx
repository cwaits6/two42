import type { AttendeeLists, AttendeePerson } from "@/lib/events/attendees";
import {
  choiceTotalsLine,
  FOOD_TITLE,
  foodNeedsLines,
  NO_FOOD_NEEDS,
  NOTES_TITLE,
  saidEntries,
  type AnswerAsks,
  type HostDetails,
} from "@/lib/events/answerDetails";

import type { WaitingList } from "@/lib/events/spots";

interface NotesAndAnswersProps {
  asks: AnswerAsks;
  details: HostDetails;
  /** The attendee list these belong to. */
  lists: AttendeeLists;
  waiting?: WaitingList<AttendeePerson>;
  /** Everyone who can be named, for a writer with no answer of their own. */
  everyone: AttendeePerson[];
}

const TITLE = "font-serif text-xl font-medium tracking-tight text-foreground";

/** What people told the hosts for one date. Only hosts are given it. */
export function NotesAndAnswers({ asks, details, lists, waiting, everyone }: NotesAndAnswersProps) {
  const going = lists.going.people;
  const waitingPeople = waiting?.entries.flatMap((entry) => entry.people) ?? [];
  const answered = [...waitingPeople, ...lists.maybe.people, ...lists.no.people];
  const entries = saidEntries(asks.questions, details, going, answered, everyone);
  const totals = asks.questions.flatMap((q) => {
    const line = choiceTotalsLine(q, details.totals);
    return line ? [{ id: q.id, prompt: q.prompt, line }] : [];
  });
  const foodNeeds = foodNeedsLines(going, details);
  const hasNotes = entries.length + totals.length > 0;

  return (
    <>
      {hasNotes && (
        <section aria-labelledby="notes-and-answers" className="mt-4 border-t border-border pt-4">
          <h3 id="notes-and-answers" className={TITLE}>
            {NOTES_TITLE}
          </h3>
          {totals.map(({ id, prompt, line }) => (
            <div key={id} className="mt-2" data-testid="choice-totals">
              <p className="break-words text-base text-muted-foreground">{prompt}</p>
              <p className="break-words text-base font-semibold text-foreground">{line}</p>
            </div>
          ))}
          {entries.length > 0 && (
            <ul className="mt-3 divide-y divide-border">
              {entries.map(({ key, notes, answers }) => (
                <li key={key} className="space-y-2 py-3" data-testid="said-entry">
                  {notes.map((note, i) => (
                    <p key={`${i}-${note}`} className="whitespace-pre-line break-words text-base text-foreground">
                      {note}
                    </p>
                  ))}
                  {answers.map(({ questionId, prompt, lines }) => (
                    <div key={questionId}>
                      <p className="break-words text-base text-muted-foreground">{prompt}</p>
                      {lines.map((line, i) => (
                        <p key={`${i}-${line}`} className="break-words text-base text-foreground">
                          {line}
                        </p>
                      ))}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {asks.foodNeeds && (
        <section aria-labelledby="food-needs" className="mt-4 border-t border-border pt-4">
          <h3 id="food-needs" className={TITLE}>
            {FOOD_TITLE}
          </h3>
          {foodNeeds.length === 0 ? (
            <p className="mt-1 text-base text-muted-foreground">{NO_FOOD_NEEDS}</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {foodNeeds.map((line, i) => (
                <li key={`${i}-${line}`} className="whitespace-pre-line break-words text-base text-foreground">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
