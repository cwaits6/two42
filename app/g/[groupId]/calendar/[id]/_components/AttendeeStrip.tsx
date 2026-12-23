import {
  ATTENDEE_LISTS,
  countParts,
  type AttendeeLists,
  type AttendeePerson,
} from "@/lib/events/attendees";
import { NO_HOST_DETAILS, othersChoiceLines, type HostDetails } from "@/lib/events/answerDetails";
import type { EventQuestion } from "@/lib/events/questions";
import { displayName } from "@/lib/names";
import {
  adultsLine,
  childcareTotalLine,
  countsLines,
  householdEntries,
  includesOthersLine,
  kidsLine,
  type CountsRow,
  type HeadCountTotals,
} from "@/lib/events/headCounts";
import { NO_WAITING_LIST, type WaitingList as Waiting } from "@/lib/events/spots";
import { PersonAvatar } from "./PersonAvatar";
import { WaitingList } from "./WaitingList";

interface AttendeeStripProps {
  lists: AttendeeLists;
  /** The answers with no spot yet; no one is named on it for "counts". */
  waiting?: Waiting<AttendeePerson>;
  /** "host" lists every answer, "names" who is going or may be, "counts" how many without saying who. */
  view: "host" | "names" | "counts";
  /** For a host only: what each household going brings, on one line under its people. */
  householdCounts?: CountsRow[];
  /** The date's totals; none when the event doesn't ask for head counts. */
  totals?: HeadCountTotals | null;
  /** For a host only: what the event asks, and the choices of each household's others coming. */
  questions?: readonly EventQuestion[];
  details?: HostDetails;
}

const ROW_HEIGHT_PX = 48;
const MAX_VISIBLE_ROWS = 5;

// Padding and border around an entry, and the counts under its people, which wrap to two lines.
const ENTRY_BOX_PX = 18;
const COUNTS_LINE_PX = 54;

const LIST_CLASS = "-mr-1 space-y-1.5 overflow-y-auto pr-1";
const LIST_STYLE = { maxHeight: ROW_HEIGHT_PX * MAX_VISIBLE_ROWS };

/** Room for five people with what surrounds their entries, so a short list never scrolls. */
function householdListStyle(entries: Entry[]) {
  let people = 0;
  let extra = 0;
  for (const entry of entries) {
    if (people >= MAX_VISIBLE_ROWS) break;
    people += entry.people.length;
    extra += (isBoxed(entry) ? ENTRY_BOX_PX : 0) + (entry.line ? COUNTS_LINE_PX : 0);
  }
  return { maxHeight: LIST_STYLE.maxHeight + extra };
}

function PersonRow({ person, isMaybe = false }: { person: AttendeePerson; isMaybe?: boolean }) {
  return (
    <li className="flex items-center gap-3">
      <PersonAvatar id={person.id} person={person} photo={person.avatar_url} />
      <span className="flex-1 truncate font-sans text-base text-foreground">{displayName(person)}</span>
      {isMaybe && <span className="shrink-0 font-sans text-base text-muted-foreground">Maybe</span>}
    </li>
  );
}

interface Entry {
  key: string;
  people: AttendeePerson[];
  line: string;
}

const isBoxed = (entry: Entry) => entry.people.length > 1 || entry.line !== "";

/** What a household brings, on one line; empty when it brings nothing. */
const countsLine = (counts: CountsRow | null, questions: readonly EventQuestion[], details: HostDetails): string =>
  counts ? [...countsLines(counts), ...othersChoiceLines(questions, details.others, counts)].join(" · ") : "";

function entriesOf(
  people: AttendeePerson[],
  sets: CountsRow[],
  questions: readonly EventQuestion[],
  details: HostDetails,
): Entry[] {
  return householdEntries(people, sets).map(({ key, people, counts }) => ({
    key,
    people,
    line: countsLine(counts, questions, details),
  }));
}

function HouseholdList({ labelledBy, entries }: { labelledBy: string; entries: Entry[] }) {
  return (
    <ul tabIndex={0} aria-labelledby={labelledBy} className={LIST_CLASS} style={householdListStyle(entries)}>
      {entries.map((entry) =>
        isBoxed(entry) ? (
          <li key={entry.key} data-testid="household-entry" className="rounded-xl border border-border p-2">
            <ul className="space-y-1.5">
              {entry.people.map((person) => (
                <PersonRow key={person.id} person={person} />
              ))}
            </ul>
            {entry.line && <p className="mt-1.5 font-sans text-base text-muted-foreground">{entry.line}</p>}
          </li>
        ) : (
          <PersonRow key={entry.key} person={entry.people[0]} />
        ),
      )}
    </ul>
  );
}

// Every list is focusable, so one longer than its box scrolls from the keyboard.
function HostLists({
  lists,
  householdCounts,
  questions,
  details,
}: Required<Pick<AttendeeStripProps, "lists" | "householdCounts" | "questions" | "details">>) {
  return (
    <div className="space-y-5">
      {ATTENDEE_LISTS.filter(({ key }) => lists[key].count > 0).map(({ key, heading, byHousehold }) => (
        <section key={key} aria-labelledby={`attendees-${key}`}>
          <h3
            id={`attendees-${key}`}
            className="mb-2 flex items-baseline justify-between gap-3 font-sans text-base font-semibold text-foreground"
          >
            {heading} <span className="font-normal text-muted-foreground">{lists[key].count}</span>
          </h3>
          {lists[key].people.length > 0 &&
            (byHousehold ? (
              <HouseholdList
                labelledBy={`attendees-${key}`}
                entries={entriesOf(lists[key].people, key === "going" ? householdCounts.filter((set) => set.waiting_order == null) : [], questions, details)}
              />
            ) : (
              <ul tabIndex={0} aria-labelledby={`attendees-${key}`} className={LIST_CLASS} style={LIST_STYLE}>
                {lists[key].people.map((person) => (
                  <PersonRow key={person.id} person={person} />
                ))}
              </ul>
            ))}
        </section>
      ))}
    </div>
  );
}

function HeadCount({ totals }: { totals: HeadCountTotals }) {
  return (
    <div className="mt-4 border-t border-border pt-4" data-testid="head-count">
      <h3 className="font-serif text-xl font-medium tracking-tight text-foreground">Head count</h3>
      <p className="mt-1 font-sans text-base font-semibold text-foreground">
        {adultsLine(totals.adults)} · {kidsLine(totals.kids)}
      </p>
      {totals.others > 0 && (
        <p className="font-sans text-base text-muted-foreground">{includesOthersLine(totals.others)}</p>
      )}
      {!!totals.childcare_kids && (
        <p className="font-sans text-base text-foreground">{childcareTotalLine(totals.childcare_kids)}</p>
      )}
    </div>
  );
}

export function AttendeeStrip({
  lists,
  waiting = NO_WAITING_LIST,
  view,
  householdCounts = [],
  totals,
  questions = [],
  details = NO_HOST_DETAILS,
}: AttendeeStripProps) {
  const { going, maybe, no, noReply } = lists;
  const parts = countParts({
    going: going.count,
    maybe: maybe.count,
    ...(view === "host" ? { no: no.count, noReply: noReply.count } : {}),
  });
  if (parts.length === 0 && waiting.size === 0) return null;
  const [first, ...rest] = parts;
  const named = view === "names" && going.people.length + maybe.people.length > 0;

  return (
    <div>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-3 ${named || view === "host" ? "mb-4" : ""}`}>
        <h2 className="font-serif text-xl font-medium tracking-tight text-foreground">
          Who&apos;s coming
        </h2>
        {parts.length > 0 && (
          <span className="font-sans text-base text-muted-foreground">
            {going.count > 0 ? <strong className="font-semibold text-brand-primary-text">{first}</strong> : first}
            {rest.map((part) => ` · ${part}`).join("")}
          </span>
        )}
      </div>
      {view === "host" && (
        <HostLists lists={lists} householdCounts={householdCounts} questions={questions} details={details} />
      )}
      {named && (
        <ul className={LIST_CLASS} style={LIST_STYLE}>
          {going.people.map((person) => (
            <PersonRow key={person.id} person={person} />
          ))}
          {maybe.people.map((person) => (
            <PersonRow key={person.id} person={person} isMaybe />
          ))}
        </ul>
      )}
      {waiting.size > 0 && (
        <WaitingList
          list={waiting}
          lineOf={(counts) => (view === "host" ? countsLine(counts, questions, details) : "")}
        />
      )}
      {totals && going.count > 0 && <HeadCount totals={totals} />}
    </div>
  );
}
