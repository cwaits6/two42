import { NO_ANSWER, othersChoiceLines, type AnswerAsks, type HostDetails } from "@/lib/events/answerDetails";
import { ATTENDEE_LISTS, type AttendeeListKey, type AttendeeLists, type AttendeePerson } from "@/lib/events/attendees";
import { byLastName } from "@/lib/events/coHosts";
import {
  asksAboutChildcare,
  asksForOthers,
  householdEntries,
  type CountsRow,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import { householdLabel, signUpsOf, type EventItemList, type ItemSignUp } from "@/lib/events/items";
import type { WaitingList } from "@/lib/events/spots";
import { filenameSlug } from "@/lib/members/format";
import { guardCell, serializeCsv } from "@/lib/members/csv";
import { displayName, hasName } from "@/lib/names";
import { dayKey } from "@/lib/time/zone";

// A host's attendee list for one date: who is on it, how each household is named, and the CSV file.
// Everything comes from the lists the event's page shows, so the file can't say more than the page.

export const WAITING_ANSWER = "Waiting list";

export const HEADINGS = {
  name: "Name",
  household: "Household",
  answer: "Answer",
  otherAdults: "Other adults coming",
  otherKids: "Other kids coming",
  childcare: "Kids needing childcare",
  note: "Note to the hosts",
  foodNeeds: "Food needs",
  items: "What's needed",
} as const;

/** One date as its hosts read it. */
export interface HostRead {
  title: string;
  start: string;
  end: string | null;
  isCancelled: boolean;
  timeZone: string;
  groupName: string;
  lists: AttendeeLists;
  waiting: WaitingList<AttendeePerson>;
  /** Everyone the page can name: the group's people, then those outside it. */
  everyone: readonly AttendeePerson[];
  counts: readonly CountsRow[];
  settings: HeadCountSettings;
  asks: AnswerAsks;
  details: HostDetails;
  items: EventItemList;
}

/** An answer's people who are named together, on one of the five lists or on none. */
export interface ListedEntry {
  /** Null for someone on none of the lists. */
  list: AttendeeListKey | "waiting" | null;
  /** The list's name; empty for none. */
  answer: string;
  /** On the waiting list only: the answer's number. */
  number: number | null;
  familyId: string | null;
  people: AttendeePerson[];
  counts: CountsRow | null;
}

/** A household as the list names it. */
export interface ListedHousehold {
  id: string;
  name: string;
  /** The first name of who signed it up for the first item on the date's list. */
  signer: string | null;
}

export interface Listing {
  /** In the file's order. */
  entries: ListedEntry[];
  /** Households with a sign-up and nobody in `entries` to hold it, in the items' order. */
  signedUpOnly: string[];
  /** Every household whose name shows on the list. */
  households: ReadonlyMap<string, ListedHousehold>;
}

/** Each sign-up with its item, in the order of the items. */
const signUpsInOrder = (items: EventItemList): { signUp: ItemSignUp; item: string; position: number }[] =>
  items.items.flatMap((item, position) => signUpsOf(items, item.id).map((signUp) => ({ signUp, item: item.name, position })));

/**
 * Who is on the list. `householdNames` are the directory's own, so a household it doesn't show has
 * none here either. Someone only the what's-needed list names comes from their sign-up, with no
 * household.
 */
export function listingOf(read: HostRead, householdNames: ReadonlyMap<string, string>): Listing {
  const goingSets = read.counts.filter((set) => set.waiting_order == null);
  const entries: ListedEntry[] = ATTENDEE_LISTS.flatMap(({ key, heading }) =>
    householdEntries(read.lists[key].people, key === "going" ? goingSets : []).map(({ people, counts }) => ({
      list: key,
      answer: heading,
      number: null,
      familyId: people[0].family_id,
      people,
      counts,
    })),
  );
  for (const { number, people, counts } of read.waiting.entries) {
    entries.push({ list: "waiting", answer: WAITING_ANSWER, number, familyId: people[0].family_id, people, counts });
  }

  const signUps = signUpsInOrder(read.items);
  const listed = new Set(entries.flatMap((entry) => entry.people.map((p) => p.id)));
  const saidOrSigned = new Set([
    ...[...read.details.notes, ...read.details.shortAnswers].map((row) => row.profile_id),
    ...signUps.map(({ signUp }) => signUp.profile_id),
  ]);
  const others = read.everyone.filter((p) => !listed.has(p.id) && saidOrSigned.has(p.id));
  const named = new Set([...listed, ...others.map((p) => p.id)]);
  for (const { signUp } of signUps) {
    const { profile_id: id, first_name, last_name, preferred_name, suffix, avatar_url } = signUp;
    if (!id || named.has(id) || !hasName(signUp)) continue;
    named.add(id);
    others.push({ id, first_name, last_name, preferred_name, suffix, avatar_url, family_id: null });
  }
  for (const { people } of householdEntries(others.sort(byLastName), [])) {
    entries.push({ list: null, answer: "", number: null, familyId: people[0].family_id, people, counts: null });
  }

  const households = new Map<string, ListedHousehold>();
  const signers = new Map<string, string | null>();
  const placed = new Set(entries.map((entry) => entry.familyId));
  const signedUpOnly: string[] = [];
  for (const { signUp } of signUps) {
    const household = signUp.household;
    if (!household || signers.has(household.id)) continue;
    signers.set(household.id, household.signer);
    if (placed.has(household.id)) continue;
    signedUpOnly.push(household.id);
    households.set(household.id, { id: household.id, name: household.name, signer: household.signer });
  }
  for (const { familyId } of entries) {
    const name = familyId ? householdNames.get(familyId) : undefined;
    if (familyId && name !== undefined) households.set(familyId, { id: familyId, name, signer: signers.get(familyId) ?? null });
  }
  return { entries, signedUpOnly, households };
}

/** The households whose name another one on the list has too; capital letters and spaces at the ends make no difference. */
export function sharedNameIds(households: Listing["households"]): Set<string> {
  const byName = new Map<string, string[]>();
  for (const { id, name } of households.values()) {
    const key = name.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), id]);
  }
  return new Set([...byName.values()].filter((ids) => ids.length > 1).flat());
}

// The order event_item_household() lists a household's adults in.
const RANK: Record<string, number> = { primary: 1, spouse: 2, parent: 4, sibling: 5 };

const firstName = (p: AttendeePerson) => p.preferred_name?.trim() || p.first_name?.trim() || "";
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Each household's name on the list, with its adults' first names where another household on the
 * list has the same one. `group` is the group's people, among whom a hidden person has no
 * household and a pending one is missing, so neither's name is ever added.
 */
export function householdLabels(
  { households }: Listing,
  group: readonly AttendeePerson[],
  relationships: ReadonlyMap<string, string | null>,
): Map<string, string> {
  const shared = sharedNameIds(households);
  const adultsOf = (familyId: string) =>
    group
      .filter((p) => p.family_id === familyId && firstName(p) && (relationships.get(p.id) ?? "child") !== "child")
      .map((p) => ({ id: p.id, name: firstName(p), rank: RANK[relationships.get(p.id)!] ?? 10 }))
      .sort((a, b) => a.rank - b.rank || compare(a.name, b.name) || compare(a.id, b.id))
      .map((p) => p.name);
  return new Map(
    [...households.values()].map(({ id, name, signer }) => [
      id,
      householdLabel({ id, name, signer, is_shared_name: shared.has(id), adults: shared.has(id) ? adultsOf(id) : [] }),
    ]),
  );
}

const by = <Row, V>(rows: readonly Row[], key: (row: Row) => string, value: (row: Row) => V) =>
  new Map(rows.map((row) => [key(row), value(row)]));
const pair = (personId: string, questionId: string) => `${personId} ${questionId}`;

/** What each person's cell says under each question, as "Notes and answers" on the page says it. */
function answerCells({ entries }: Listing, asks: AnswerAsks, details: HostDetails): Map<string, string> {
  const shorts = by(details.shortAnswers, (a) => pair(a.profile_id, a.question_id), (a) => a.answer);
  const picks = by(details.choices, (a) => pair(a.profile_id, a.question_id), (a) => a.choice_id);
  const wrote = new Set([...details.notes, ...details.shortAnswers].map((row) => row.profile_id));
  const goingIds = new Set(entries.filter((e) => e.list === "going").flatMap((e) => e.people.map((p) => p.id)));
  // Someone with no answer is in "Notes and answers" only for what they wrote.
  const onPage = entries.flatMap(({ list, people }) =>
    list === null || list === "noReply" ? people.filter((p) => wrote.has(p.id)) : people,
  );

  const cells = new Map<string, string>();
  for (const { people } of householdEntries(onPage, [])) {
    const firstGoing = people.find((p) => goingIds.has(p.id));
    for (const question of asks.questions) {
      let anyone = false;
      for (const person of people) {
        const key = pair(person.id, question.id);
        const said =
          question.kind === "short_answer" ? shorts.get(key) : question.choices.find((c) => c.id === picks.get(key))?.label;
        if (said) cells.set(key, said);
        else if (question.kind === "choice" && goingIds.has(person.id)) cells.set(key, NO_ANSWER);
        anyone ||= !!said;
      }
      if (question.kind === "short_answer" && !anyone && firstGoing) cells.set(pair(firstGoing.id, question.id), NO_ANSWER);
    }
  }
  return cells;
}

/** One sign-up in a cell, by where its item stands on the date's list. */
interface SignedItem {
  position: number;
  text: string;
}

/** What each person and each household signed up for: "Main dish: Lasagna" with a note, "Setup crew" without. */
function signUpCells(items: EventItemList): { ofPerson: Map<string, SignedItem[]>; ofHousehold: Map<string, SignedItem[]> } {
  const ofPerson = new Map<string, SignedItem[]>();
  const ofHousehold = new Map<string, SignedItem[]>();
  for (const { signUp, item, position } of signUpsInOrder(items)) {
    const [cells, id] = signUp.household ? [ofHousehold, signUp.household.id] : [ofPerson, signUp.profile_id];
    if (id) cells.set(id, [...(cells.get(id) ?? []), { position, text: signUp.note ? `${item}: ${signUp.note}` : item }]);
  }
  return { ofPerson, ofHousehold };
}

const itemsCell = (signed: readonly SignedItem[] = []) =>
  [...signed].sort((a, b) => a.position - b.position).map(({ text }) => text).join("; ");

const numberCell = (n: number | undefined) => (n ? String(n) : "");

/** The file's rows, its headings first. A number or a sign-up of a whole household is on one row only. */
export function attendeeRows(read: HostRead, listing: Listing, labels: ReadonlyMap<string, string>): string[][] {
  const { asks, settings, items } = read;
  // The page shows what someone wrote only when it can name them itself, not when their sign-up does.
  const named = new Set(read.everyone.map((p) => p.id));
  const details: HostDetails = {
    ...read.details,
    notes: read.details.notes.filter((n) => named.has(n.profile_id)),
    shortAnswers: read.details.shortAnswers.filter((a) => named.has(a.profile_id)),
  };
  const others = asksForOthers(settings);
  const childcare = asksAboutChildcare(settings);
  const hasItems = items.items.length > 0;
  const notes = by(details.notes, (n) => n.profile_id, (n) => n.note);
  const foodNeeds = by(details.foodNeeds, (f) => f.profile_id, (f) => f.food_needs);
  const answers = answerCells(listing, asks, details);
  const { ofPerson, ofHousehold } = signUpCells(items);

  const rowOf = (cells: {
    name?: string;
    household?: string;
    answer?: string;
    counts?: CountsRow | null;
    note?: string;
    foodNeeds?: string;
    answers?: string[];
    items?: SignedItem[];
  }): string[] => [
    cells.name ?? "",
    cells.household ?? "",
    cells.answer ?? "",
    ...(others ? [numberCell(cells.counts?.others_adults), numberCell(cells.counts?.others_kids)] : []),
    ...(childcare ? [numberCell(cells.counts?.childcare_kids)] : []),
    cells.note ?? "",
    ...(asks.foodNeeds ? [cells.foodNeeds ?? ""] : []),
    ...asks.questions.map((_, i) => cells.answers?.[i] ?? ""),
    ...(hasItems ? [itemsCell(cells.items)] : []),
  ];

  const rows = [
    [
      HEADINGS.name,
      HEADINGS.household,
      HEADINGS.answer,
      ...(others ? [HEADINGS.otherAdults, HEADINGS.otherKids] : []),
      ...(childcare ? [HEADINGS.childcare] : []),
      HEADINGS.note,
      ...(asks.foodNeeds ? [HEADINGS.foodNeeds] : []),
      ...asks.questions.map((q) => q.prompt),
      ...(hasItems ? [HEADINGS.items] : []),
    ],
  ];
  for (const { list, answer, familyId, people, counts } of listing.entries) {
    people.forEach((person, i) => {
      const held = i === 0 ? counts : null;
      // The first row of the household takes its sign-ups, so no later one does.
      const household = familyId ? ofHousehold.get(familyId) : undefined;
      if (familyId) ofHousehold.delete(familyId);
      rows.push(
        rowOf({
          name: displayName(person),
          household: familyId ? labels.get(familyId) : "",
          answer,
          counts: held,
          note: notes.get(person.id),
          foodNeeds: list === "going" ? foodNeeds.get(person.id) : "",
          answers: asks.questions.map((q) =>
            [answers.get(pair(person.id, q.id)), ...(held ? othersChoiceLines([q], details.others, held) : [])]
              .filter(Boolean)
              .join("; "),
          ),
          items: [...(ofPerson.get(person.id) ?? []), ...(household ?? [])],
        }),
      );
    });
  }
  for (const id of listing.signedUpOnly) rows.push(rowOf({ household: labels.get(id), items: ofHousehold.get(id) }));
  return rows;
}

// Excel reads a file with no byte order mark as another alphabet and breaks every accent.
const BYTE_ORDER_MARK = "\uFEFF";

/** Every cell is guarded: names, questions, items and notes are all typed by people. */
export const attendeeCsv = (rows: string[][]): string =>
  BYTE_ORDER_MARK + serializeCsv(rows.map((row) => row.map(guardCell)));

export const attendeeFileName = ({ title, start, timeZone }: Pick<HostRead, "title" | "start" | "timeZone">): string =>
  `${["attendee-list", filenameSlug(title), dayKey(start, timeZone)].filter(Boolean).join("-")}.csv`;
