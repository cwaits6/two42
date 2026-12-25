// Copied from lib/events/coHosts.ts in the web app; keep the two in step.
import { displayName, hasName, type NameParts } from "./names";

export const HOSTED_BY = "Hosted by";
export const CO_HOSTS_LABEL = "Co-hosts";
export const CO_HOSTS_HELP = "Co-hosts can edit this event and see every answer.";
export const ADD_CO_HOST = "Add co-host";
export const SEARCH_MEMBERS = "Search members";
export const NO_OTHER_MEMBERS = "No other members to add.";
export const NO_MATCHES = "No one matches your search.";
export const ADD_FAILED = "Couldn't add the co-host. Try again.";
export const REMOVE_FAILED = "Couldn't remove the co-host. Try again.";
/** Shown in place of the whole event's own settings on the form for one date. */
export const WHOLE_EVENT_LINE = "Co-hosts and other event settings are set on the whole event.";
export const SHOW_AS_HOST_LABEL = "Show me as a host";
export const SHOW_AS_HOST_HELP =
  "Turn this off to leave your name out of Hosted by. You can still edit the event and see every answer.";

export const moreMembers = (count: number) => `${count} more. Search to find anyone in the group.`;
export const foundMembers = (count: number) => `${count} found`;
export const removeLabel = (person: NameParts | null) => `Remove ${displayName(person)}`;
export const addLabel = (person: NameParts) => `Add ${displayName(person)}`;

/** How many members the add mode lists before a search. */
export const CO_HOST_LIMIT = 7;

export interface HostPerson extends NameParts {
  id: string;
  avatar_url: string | null;
}

/** `person` is null when the viewer can't read their profile. */
export interface CoHost {
  id: string;
  person: HostPerson | null;
}

export interface EventHosts {
  /** The person who made the event; null when none is on record. */
  maker: CoHost | null;
  /** False when the maker chose not to show under "Hosted by"; they are still the maker. */
  makerShown: boolean;
  coHosts: CoHost[];
}

/** The row an event's hosts belong to: the series for one of its dates. */
export function eventRootId(event: { id: string; series_id: string | null }): string {
  return event.series_id ?? event.id;
}

/** Who "Hosted by" names: the maker first unless they chose not to show, each person once, no one the viewer can't read. */
export function orderedHosts({ maker, makerShown, coHosts }: EventHosts): HostPerson[] {
  const seen = new Set<string>();
  // A maker can also hold a co-host row, when the event's maker is changed to a co-host.
  const listed = maker && !makerShown ? coHosts.filter((h) => h.id !== maker.id) : coHosts;
  return [...(maker && makerShown ? [maker] : []), ...listed].flatMap(({ id, person }) => {
    if (!person || !hasName(person) || seen.has(id)) return [];
    seen.add(id);
    return [person];
  });
}

export function byLastName(a: NameParts, b: NameParts): number {
  return (
    (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? "")
  );
}

export interface CoHostChoices {
  rows: HostPerson[];
  /** Members left out of `rows`; always 0 while searching. */
  more: number;
  /** How many match the search; null when there is no search or no match. */
  found: number | null;
  /** The line shown when `rows` is empty. */
  empty: string | null;
}

/** What the add mode lists: the first few members without a search, every match with one. */
export function coHostChoices(people: HostPerson[], takenIds: string[], query: string): CoHostChoices {
  const taken = new Set(takenIds);
  const available = people.filter((p) => !taken.has(p.id));
  if (available.length === 0) return { rows: [], more: 0, found: null, empty: NO_OTHER_MEMBERS };

  const q = query.trim().toLowerCase();
  if (!q) {
    const rows = available.slice(0, CO_HOST_LIMIT);
    return { rows, more: available.length - rows.length, found: null, empty: null };
  }
  // Each full name is searched on its own, so "Bob Smith" finds Robert "Bob" Smith.
  const fullName = (given: string | null | undefined, last: string | null) => [given, last].filter(Boolean).join(" ");
  const rows = available.filter((p) =>
    [fullName(p.first_name, p.last_name), fullName(p.preferred_name, p.last_name)].some((name) =>
      name.toLowerCase().includes(q),
    ),
  );
  if (rows.length === 0) return { rows, more: 0, found: null, empty: NO_MATCHES };
  return { rows, more: 0, found: rows.length, empty: null };
}
