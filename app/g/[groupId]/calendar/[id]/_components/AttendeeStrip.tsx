import type { CSSProperties, ReactNode } from "react";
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
import { PersonAvatar } from "@/components/events/PersonAvatar";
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
  /** What a host does with the lists, above them. */
  action?: ReactNode;
}

const ROW_HEIGHT_PX = 48;
const MAX_VISIBLE_ROWS = 5;

// Padding and border around an entry, and the counts under its people, which wrap to two lines.
const ENTRY_BOX_PX = 18;
const COUNTS_LINE_PX = 54;

const LIST_CLASS = "-mr-1 space-y-1.5 overflow-y-auto pr-1";
// A line down the side takes less of a column than a box does.
const HOUSEHOLD_CLASS =
  "rounded-xl border border-border p-2 @xl:rounded-none @xl:border-y-0 @xl:border-r-0 @xl:border-l-2 @xl:py-0 @xl:pr-0 @xl:pl-1.5";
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

function PersonRow({ person }: { person: AttendeePerson }) {
  return (
    <li className="flex items-center gap-2 @xl:gap-1.5">
      <PersonAvatar id={person.id} person={person} photo={person.avatar_url} className="@xl:h-8 @xl:w-8" />
      <span className="min-w-0 flex-1 break-words font-sans text-base leading-snug text-foreground">{displayName(person)}</span>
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
          <li key={entry.key} data-testid="household-entry" className={HOUSEHOLD_CLASS}>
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

/** A list's heading with how many are on it, over its people. */
function ListSection({ id, heading, count, children }: { id: string; heading: string; count: number; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h3 id={id} className="mb-2 flex items-baseline justify-between gap-3 font-sans text-base font-semibold text-foreground">
        {heading} <span className="font-normal text-muted-foreground">{count}</span>
      </h3>
      {children}
    </section>
  );
}

const PeopleList = ({ labelledBy, people }: { labelledBy: string; people: AttendeePerson[] }) => (
  <ul tabIndex={0} aria-labelledby={labelledBy} className={LIST_CLASS} style={LIST_STYLE}>
    {people.map((person) => (
      <PersonRow key={person.id} person={person} />
    ))}
  </ul>
);

// Every list is focusable, so one longer than its box scrolls from the keyboard.
function HostLists({
  lists,
  householdCounts,
  questions,
  details,
}: Required<Pick<AttendeeStripProps, "lists" | "householdCounts" | "questions" | "details">>) {
  const shown = ATTENDEE_LISTS.filter(({ key }) => lists[key].count > 0);
  return (
    <div
      className="grid gap-5 @md:grid-cols-2 @xl:grid-cols-[minmax(0,1.1fr)_repeat(var(--others),minmax(0,1fr))] @xl:gap-3"
      style={{ "--others": Math.max(shown.length - 1, 1) } as CSSProperties}
    >
      {shown.map(({ key, heading, byHousehold }) => (
        <ListSection key={key} id={`attendees-${key}`} heading={heading} count={lists[key].count}>
          {lists[key].people.length > 0 &&
            (byHousehold ? (
              <HouseholdList
                labelledBy={`attendees-${key}`}
                entries={entriesOf(lists[key].people, key === "going" ? householdCounts.filter((set) => set.waiting_order == null) : [], questions, details)}
              />
            ) : (
              <PeopleList labelledBy={`attendees-${key}`} people={lists[key].people} />
            ))}
        </ListSection>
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
  action,
}: AttendeeStripProps) {
  const { going, maybe, no, noReply } = lists;
  const parts = countParts({
    going: going.count,
    maybe: maybe.count,
    ...(view === "host" ? { no: no.count, noReply: noReply.count } : {}),
  });
  if (parts.length === 0 && waiting.size === 0 && !action) return null;
  const [first, ...rest] = parts;
  const named = view === "names" && going.people.length + maybe.people.length > 0;

  return (
    <div className="@container">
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
      {action && <div className="mb-5">{action}</div>}
      {view === "host" && (
        <HostLists lists={lists} householdCounts={householdCounts} questions={questions} details={details} />
      )}
      {named && (
        <div className="grid gap-5 @md:grid-cols-2">
          {ATTENDEE_LISTS.filter(({ key }) => (key === "going" || key === "maybe") && lists[key].people.length > 0).map(({ key, heading }) => (
            <ListSection key={key} id={`attendees-${key}`} heading={heading} count={lists[key].count}>
              <PeopleList labelledBy={`attendees-${key}`} people={lists[key].people} />
            </ListSection>
          ))}
        </div>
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
