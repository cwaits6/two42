import {
  ATTENDEE_LISTS,
  countParts,
  householdEntries,
  type AttendeeLists,
  type AttendeePerson,
} from "@/lib/events/attendees";
import { displayName } from "@/lib/names";
import { PersonAvatar } from "./PersonAvatar";

interface AttendeeStripProps {
  lists: AttendeeLists;
  /** "host" lists every answer, "names" who is going or may be, "counts" how many without saying who. */
  view: "host" | "names" | "counts";
}

const ROW_HEIGHT_PX = 48;
const MAX_VISIBLE_ROWS = 5;

// Padding and border around a household. Five rows hold at most two households.
const HOUSEHOLD_BOX_PX = 18;
const MAX_VISIBLE_HOUSEHOLDS = 2;

const LIST_CLASS = "-mr-1 space-y-1.5 overflow-y-auto pr-1";
const LIST_STYLE = { maxHeight: ROW_HEIGHT_PX * MAX_VISIBLE_ROWS };

function householdListStyle(people: AttendeePerson[]) {
  const boxes = householdEntries(people).filter((entry) => entry.people.length > 1).length;
  return { maxHeight: LIST_STYLE.maxHeight + Math.min(boxes, MAX_VISIBLE_HOUSEHOLDS) * HOUSEHOLD_BOX_PX };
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

function HouseholdRows({ people }: { people: AttendeePerson[] }) {
  return householdEntries(people).map((entry) =>
    entry.people.length === 1 ? (
      <PersonRow key={entry.key} person={entry.people[0]} />
    ) : (
      <li key={entry.key} data-testid="household-entry" className="rounded-xl border border-border p-2">
        <ul className="space-y-1.5">
          {entry.people.map((person) => (
            <PersonRow key={person.id} person={person} />
          ))}
        </ul>
      </li>
    ),
  );
}

function HostLists({ lists }: { lists: AttendeeLists }) {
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
          {lists[key].people.length > 0 && (
            // Focusable, so a list longer than its box scrolls from the keyboard.
            <ul
              tabIndex={0}
              aria-labelledby={`attendees-${key}`}
              className={LIST_CLASS}
              style={byHousehold ? householdListStyle(lists[key].people) : LIST_STYLE}
            >
              {byHousehold ? (
                <HouseholdRows people={lists[key].people} />
              ) : (
                lists[key].people.map((person) => <PersonRow key={person.id} person={person} />)
              )}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

export function AttendeeStrip({ lists, view }: AttendeeStripProps) {
  const { going, maybe, no, noReply } = lists;
  const parts = countParts({
    going: going.count,
    maybe: maybe.count,
    ...(view === "host" ? { no: no.count, noReply: noReply.count } : {}),
  });
  if (parts.length === 0) return null;
  const [first, ...rest] = parts;
  const named = view === "names" && going.people.length + maybe.people.length > 0;

  return (
    <div>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-3 ${named || view === "host" ? "mb-4" : ""}`}>
        <h2 className="font-serif text-xl font-medium tracking-tight text-foreground">
          Who&apos;s coming
        </h2>
        <span className="font-sans text-base text-muted-foreground">
          {going.count > 0 ? <strong className="font-semibold text-brand-primary-text">{first}</strong> : first}
          {rest.map((part) => ` · ${part}`).join("")}
        </span>
      </div>
      {view === "host" && <HostLists lists={lists} />}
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
    </div>
  );
}
