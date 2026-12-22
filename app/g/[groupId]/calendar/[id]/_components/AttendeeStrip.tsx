import { displayName, initials } from "@/lib/names";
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
import type { RsvpStatus } from "@/lib/types";

export interface Attendee {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  family_id: string | null;
  status: RsvpStatus;
}

interface AttendeeStripProps {
  attendees: Attendee[];
  /** For a host only: each household's counts as they show now. Given, a household's Going people sit together. */
  householdCounts?: CountsRow[] | null;
  /** The date's totals; none when the event doesn't ask for head counts. */
  totals?: HeadCountTotals | null;
}

const PALETTE = [
  "var(--color-brand-primary)",
  "var(--color-brand-accent)",
  "var(--color-avatar-sage)",
  "var(--color-avatar-tan)",
  "var(--color-brand-primary-light)",
];

function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

const ROW_HEIGHT_PX = 48;
const MAX_VISIBLE_ROWS = 5;

function PersonRow({ person }: { person: Attendee }) {
  return (
    <li className="flex items-center gap-3">
      <div
        className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full font-sans text-sm font-bold text-white"
        style={{ background: colorFor(person.id) }}
        aria-hidden="true"
      >
        {person.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={person.avatar_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          initials(person)
        )}
      </div>
      <span className="flex-1 truncate font-sans text-base text-foreground">{displayName(person)}</span>
      {person.status === "maybe" && <span className="shrink-0 font-sans text-base text-muted-foreground">Maybe</span>}
    </li>
  );
}

/** Going people by household, each household's counts on one line under its people. */
function HouseholdRows({ going, householdCounts }: { going: Attendee[]; householdCounts: CountsRow[] }) {
  return householdEntries(going, householdCounts).map(({ key, people, counts }) => {
    const line = counts ? countsLines(counts).join(" · ") : "";
    if (people.length === 1 && !line) return <PersonRow key={key} person={people[0]} />;
    return (
      <li key={key} data-testid="household-entry" className="rounded-xl border border-border p-2">
        <ul className="space-y-1.5">
          {people.map((person) => (
            <PersonRow key={person.id} person={person} />
          ))}
        </ul>
        {line && <p className="mt-1.5 font-sans text-base text-muted-foreground">{line}</p>}
      </li>
    );
  });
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

export function AttendeeStrip({ attendees, householdCounts, totals }: AttendeeStripProps) {
  const going = attendees.filter((a) => a.status === "yes");
  const maybe = attendees.filter((a) => a.status === "maybe");
  if (going.length + maybe.length === 0) return null;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-serif text-xl font-medium tracking-tight text-foreground">
          Who&apos;s coming
        </h2>
        <span className="font-sans text-base text-muted-foreground">
          {going.length > 0 && (
            <strong className="font-semibold text-brand-primary-text">{going.length} going</strong>
          )}
          {going.length > 0 && maybe.length > 0 && " · "}
          {maybe.length > 0 && `${maybe.length} maybe`}
        </span>
      </div>
      <ul
        className="-mr-1 space-y-1.5 overflow-y-auto pr-1"
        style={{ maxHeight: ROW_HEIGHT_PX * MAX_VISIBLE_ROWS }}
      >
        {householdCounts ? (
          <HouseholdRows going={going} householdCounts={householdCounts} />
        ) : (
          going.map((a) => <PersonRow key={a.id} person={a} />)
        )}
        {maybe.map((a) => (
          <PersonRow key={a.id} person={a} />
        ))}
      </ul>
      {totals && going.length > 0 && <HeadCount totals={totals} />}
    </div>
  );
}
