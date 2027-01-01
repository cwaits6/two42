// Copied from lib/family/links.ts in the web app; keep the two in step.
import { relLabel } from "./directoryDates";
import { displayName, type NameParts } from "./names";

/** What one of the two people of a family link is to the other. */
export type FamilySide = "parent" | "child";

export type FamilyGender = "male" | "female" | null;

/** A row of a person's own family: a link, a request they sent, or one they got. */
export interface FamilyRow extends NameParts {
  kind: "link" | "sent" | "got";
  id: string;
  person_id: string;
  /** What the other person is to the one whose row this is. */
  person_is: FamilySide;
  avatar_url: string | null;
  /** Null when the reader may not know it. */
  gender: FamilyGender;
  has_login: boolean;
  person_hidden?: boolean;
  viewer_hidden?: boolean;
}

/** Someone to ask, from a search or the suggestions. */
export interface FamilyCandidate extends NameParts {
  id: string;
  avatar_url: string | null;
  has_login: boolean;
  refusal?: string | null;
}

/** A family link the viewer may see on entries, with both people's names. */
export interface VisibleFamilyLink {
  parent_id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  parent_preferred_name: string | null;
  parent_suffix: string | null;
  child_id: string;
  child_first_name: string | null;
  child_last_name: string | null;
  child_preferred_name: string | null;
  child_suffix: string | null;
  child_gender: FamilyGender;
}

/** One line of the Family section on an entry. */
export interface FamilyMemberLine extends NameParts {
  id: string;
  label: string;
}

/** A request that waits for a member without an account, for the church admin. */
export interface WaitingFamilyRequest {
  id: string;
  created_at: string;
  asked_is: FamilySide;
  asker: NameParts;
  asked: NameParts;
}

export const FAMILY_HEADING = "Family";
export const FAMILY_HELP =
  "Name a parent or a grown child who is in another household. They show on your entry after they accept.";
export const FAMILY_EMPTY = "No family added.";
export const FAMILY_ADMIN_HELP = "Add a parent or a grown child who is in another household.";
export const ADD_FAMILY = "Add family";
export const SUGGESTIONS_HEADING = "People with your last name";
export const SEND_REQUEST = "Send request";
export const CANCEL_REQUEST = "Cancel request";
export const NO_MATCH = "No one matches that name.";
export const SEARCH_FAILED = "Couldn't load the search.";
export const SEARCHING = "Searching…";
export const PERSON_HIDDEN_LINE = "Hidden from the directory. Other people don't see this.";
export const VIEWER_HIDDEN_LINE = "You're hidden from the directory. Other people don't see this.";
export const SEND_FAILED = "Couldn't send the request. Try again.";
export const SAVE_FAILED = "Couldn't save. Try again.";
export const REMOVE_LINK_TITLE = "Remove this family link?";

export const REQUESTS_HEADING = "Family requests";
export const REQUESTS_HELP = "Requests that wait for a member without an account.";
export const REQUEST_ACCEPTED = "Request accepted.";
export const REQUEST_DECLINED = "Request declined.";
export const ACCEPT_FAILED = "Couldn't accept the request. Try again.";
export const DECLINE_FAILED = "Couldn't decline the request. Try again.";

/** The fewest letters a search starts with. */
export const SEARCH_MIN = 2;

export const RELATIONSHIPS: readonly { value: FamilySide; label: string }[] = [
  { value: "parent", label: "My parent" },
  { value: "child", label: "My child" },
];

/** The choices when a church admin picks someone for `person`, a member without an account. */
export function adminRelationships(person: NameParts): { value: FamilySide; label: string }[] {
  const first = shownFirstName(person);
  return [
    { value: "parent", label: `Parent of ${first}` },
    { value: "child", label: `Child of ${first}` },
  ];
}

export const shownFirstName = (p: NameParts): string =>
  p.preferred_name?.trim() || p.first_name?.trim() || displayName(p);

const opposite = (side: FamilySide): FamilySide => (side === "parent" ? "child" : "parent");

const byFirstName = (a: NameParts, b: NameParts) =>
  shownFirstName(a).localeCompare(shownFirstName(b)) || displayName(a).localeCompare(displayName(b));

/** Requests got, then family links with parents first, then requests sent. */
export function orderFamily(rows: readonly FamilyRow[]): {
  got: FamilyRow[];
  links: FamilyRow[];
  sent: FamilyRow[];
} {
  const links = rows.filter((r) => r.kind === "link");
  return {
    got: rows.filter((r) => r.kind === "got"),
    links: [
      ...links.filter((r) => r.person_is === "parent").sort(byFirstName),
      ...links.filter((r) => r.person_is === "child").sort(byFirstName),
    ],
    sent: rows.filter((r) => r.kind === "sent"),
  };
}

export const familyLabel = (row: Pick<FamilyRow, "person_is" | "gender">): string =>
  relLabel(row.person_is, row.gender);

/** The line of a link that other people can't see; a request has none. */
export function hiddenLine(row: FamilyRow): string | null {
  if (row.kind !== "link") return null;
  if (row.viewer_hidden) return VIEWER_HIDDEN_LINE;
  return row.person_hidden ? PERSON_HIDDEN_LINE : null;
}

/** Whose answer a request waits for. */
export const waitingLine = (row: FamilyRow): string =>
  row.has_login
    ? `Waiting for ${shownFirstName(row)} to accept`
    : `Waiting for a church admin to accept for ${shownFirstName(row)}`;

/** A request got, as the person asked reads it. */
export const gotLine = (row: FamilyRow): string =>
  `${displayName(row)} says you are their ${opposite(row.person_is)}.`;

/** The same request as a church admin reads it in Edit member. */
export const gotLineFor = (row: FamilyRow, person: NameParts): string =>
  `${displayName(row)} says ${shownFirstName(person)} is their ${opposite(row.person_is)}.`;

export const requestLine = (request: WaitingFamilyRequest): string =>
  `${displayName(request.asker)} says ${displayName(request.asked)} is their ${request.asked_is}.`;

export const declineTitle = (asker: NameParts): string => `Decline ${displayName(asker)}'s request?`;
export const DECLINE_OWN_BODY = "They aren't told, and they can't ask you again. You can still add them later.";
export const declineForBody = (asker: NameParts, asked: NameParts): string =>
  `${displayName(asker)} isn't told, and can't ask ${shownFirstName(asked)} again.`;
/** What a screen reader calls each button of a church admin's request row. */
export const answerName = (answer: "Accept" | "Decline", asker: NameParts): string =>
  `${answer} ${displayName(asker)}'s request`;

export const removeTitle = (person: NameParts): string => `Remove ${displayName(person)} from your family?`;
export function removeBody(row: FamilyRow): string {
  const first = shownFirstName(row);
  return `${first} no longer shows as your ${row.person_is}, and you no longer show as theirs. ${first} isn't told.`;
}
export const removeLinkBody = (one: NameParts, other: NameParts): string =>
  `${displayName(one)} and ${displayName(other)} no longer show as family. Neither is told.`;

const REFUSALS: Record<string, (first: string) => string> = {
  family: (first) => `${first} is already in your family.`,
  household: (first) => `${first} is in your household.`,
  asked: (first) => `You already asked ${first}.`,
  blocked: (first) => `You blocked ${first}. Unblock them to ask.`,
};

/** Why someone in the results can't be asked, or null when they can. */
export function refusalMessage(person: FamilyCandidate): string | null {
  if (!person.refusal) return null;
  return REFUSALS[person.refusal]?.(shownFirstName(person)) ?? SEND_FAILED;
}

const REFUSAL_BY_CODE: Record<string, string> = {
  FL002: "family",
  FL003: "household",
  FL004: "asked",
  FL005: "blocked",
};

/** What a request the server refused says; `code` is the database's. */
export function askErrorMessage(code: string | undefined, person: FamilyCandidate): string {
  return refusalMessage({ ...person, refusal: REFUSAL_BY_CODE[code ?? ""] }) ?? SEND_FAILED;
}

/**
 * The Family section of one person's entry, from every link the viewer may
 * see: parents, then children, each by first name.
 */
export function familyOf(personId: string, links: readonly VisibleFamilyLink[]): FamilyMemberLine[] {
  const parents = links
    .filter((l) => l.child_id === personId)
    .map((l) => ({
      id: l.parent_id,
      first_name: l.parent_first_name,
      last_name: l.parent_last_name,
      preferred_name: l.parent_preferred_name,
      suffix: l.parent_suffix,
      label: relLabel("parent"),
    }));
  const children = links
    .filter((l) => l.parent_id === personId)
    .map((l) => ({
      id: l.child_id,
      first_name: l.child_first_name,
      last_name: l.child_last_name,
      preferred_name: l.child_preferred_name,
      suffix: l.child_suffix,
      label: relLabel("child", l.child_gender),
    }));
  return [...parents.sort(byFirstName), ...children.sort(byFirstName)];
}

/** The same section as others could see it, from the person's own rows. */
export function familyOthersSee(rows: readonly FamilyRow[], householdIds: ReadonlySet<string>): FamilyMemberLine[] {
  return orderFamily(rows)
    .links.filter((r) => !r.person_hidden && !r.viewer_hidden && !householdIds.has(r.person_id))
    .map((r) => ({
      id: r.person_id,
      first_name: r.first_name,
      last_name: r.last_name,
      preferred_name: r.preferred_name,
      suffix: r.suffix,
      label: familyLabel(r),
    }));
}

// The question in setup.

export const SETUP_HEADING = "Are you related to anyone here?";
export const SETUP_HELP =
  "Optional. If your parent or grown child is in two42, choose them here. They show as family in the directory after they accept.";
export const SETUP_FAILED = "Couldn't send your family request. You can add family in My profile.";
export const SETUP_NOTICE = "Everything you add here shows in the directory, except a birth year.";

export interface FoundPerson {
  id: string;
  name: string;
  relationship: string | null;
  /** False for someone with no name, too: the question can't ask about them. */
  can_link: boolean;
  in_family: boolean;
}

export interface FoundHousehold {
  id: string;
  family_name: string;
  members: FoundPerson[];
}

export interface QuestionHousehold {
  id: string;
  /** Null when it is the only household listed. */
  name: string | null;
  people: { id: string; name: string }[];
}

/**
 * Whom the question in setup lists. A household with a Primary or a Spouse
 * lists only them, also when one of them is already family.
 */
export function questionHouseholds(found: readonly FoundHousehold[]): QuestionHousehold[] {
  const listed = found
    .map((household) => {
      const heads = household.members.filter((m) => m.relationship === "primary" || m.relationship === "spouse");
      const people = (heads.length > 0 ? heads : household.members).flatMap((m) =>
        m.can_link && !m.in_family ? [{ id: m.id, name: m.name }] : [],
      );
      return { id: household.id, name: household.family_name, people };
    })
    .filter((household) => household.people.length > 0);
  return listed.length > 1 ? listed : listed.map((household) => ({ ...household, name: null }));
}

/** How the person setting up will show under someone they chose as a parent. */
export const showsAsLine = (gender: FamilyGender): string =>
  `You'll show as their ${relLabel("child", gender).toLowerCase()}.`;

export type FamilyChoices = Readonly<Record<string, FamilySide>>;

/** One tap chooses, a second on the same choice clears it. */
export function toggleChoice(choices: FamilyChoices, personId: string, side: FamilySide): FamilyChoices {
  const next = { ...choices };
  if (next[personId] === side) delete next[personId];
  else next[personId] = side;
  return next;
}
