// What the church records specs do, as data: the church they build in two42,
// named from the Rock fixtures, and every call their flows make two42's Rock
// code make. The recorder makes those calls against a real seeded Rock and the
// specs replay them, so a change here means recording again.
import { PEOPLE, SENT_PERSON, personByKey } from "./fixtures.mjs";

export const CHURCH_NAME = "Fixture Records Church";

/**
 * The church's people in two42, each named for the Rock fixture they are.
 * `links` says whether the specs link the profile to that fixture. The twin is
 * left unlinked: two people in Rock share the name, so two42 only suggests.
 */
export const CHURCH_PEOPLE = [
  { key: "admin", fixture: "twoAddressPerson", role: "admin", household: "fennimoor", relationship: "primary", links: true },
  { key: "husband", fixture: "coupleSpouseA", role: "member", household: "quillfeather", relationship: "primary", links: true },
  { key: "wife", fixture: "coupleSpouseB", role: "member", household: "quillfeather", relationship: "spouse", links: true },
  { key: "stayed", fixture: "movedFromAnchor", role: "member", household: "wrenfield", relationship: "primary", links: true },
  { key: "moved", fixture: "movedPerson", role: "member", household: "wrenfield", relationship: "other", links: true },
  { key: "newHome", fixture: "movedToAnchor", role: "member", household: "larkspire", relationship: "primary", links: true },
  { key: "twin", fixture: "sameNameA", role: "member", household: "marrowby", relationship: "primary", links: false },
];

/** Households in the order two42 creates them; the first is the oldest. */
export const CHURCH_HOUSEHOLDS = ["larkspire", "fennimoor", "quillfeather", "wrenfield", "marrowby"];

export const churchPerson = (key) => {
  const found = CHURCH_PEOPLE.find((p) => p.key === key);
  if (!found) throw new Error(`The church has nobody keyed ${key}.`);
  return { ...found, ...nameOf(found.fixture) };
};

function nameOf(fixture) {
  const { firstName, lastName, birth, email } = personByKey(fixture);
  return { firstName, lastName, birth, email };
}

export const LINKED = CHURCH_PEOPLE.filter((p) => p.links).map((p) => p.key);
const lastNamesOf = (keys) => [...new Set(keys.map((key) => churchPerson(key).lastName))];
const EVERYONE = CHURCH_PEOPLE.map((p) => p.key);

/** The linked person whose birthday in two42 is their own, so two42 never asks Rock for it live. */
export const OWN_BIRTHDAY = "stayed";

/** The household the specs link to its Rock family, which is what suggests its children. */
export const LINKED_HOUSEHOLD = { household: "quillfeather", family: "coupleFamily" };
export const SUGGESTED_CHILDREN = PEOPLE.filter((p) => p.family === LINKED_HOUSEHOLD.family && p.role === "child").map((p) => p.key);
/** The child the household adds, whose photo the next refresh fetches. */
export const ADDED_CHILD = "coupleChildA";

/** The person who joins two42 and ticks the box, sent to Rock's workflow as typed. */
export const NEWCOMER = {
  firstName: SENT_PERSON.FirstName,
  lastName: SENT_PERSON.LastName,
  email: "ottoline.pennywhistle@example.test",
  phone: "(602) 555-0198",
  /** As two42 stores and sends it. */
  phoneSent: "+16025550198",
};

/**
 * Every call the specs cause, in the order a spec makes them. A `refresh`
 * stands for one run of two42's refresh for the church as it then is; the
 * recorder works out the requests from what Rock answers, as the refresh does.
 */
export const CALLS = [
  { op: "connect" },
  // The Link people list: everyone, then whoever is left once the confirmable pairs are linked.
  { op: "suggest", lastNames: lastNamesOf(EVERYONE) },
  { op: "suggest", lastNames: lastNamesOf(LINKED) },
  { op: "suggest", lastNames: lastNamesOf(EVERYONE.filter((key) => !LINKED.includes(key))) },
  // Before any field is copied, with and without a field turned on, then again from the stored mark.
  { op: "refresh", name: "refresh-first", first: true, copies: false, households: [], children: false },
  { op: "refresh", name: "refresh-copy", first: true, copies: true, anniversary: true, households: [], children: false },
  { op: "refresh", name: "refresh-again", first: false, copies: true, anniversary: true, households: [], children: false },
  { op: "refresh", name: "refresh-linked-household", first: false, copies: true, anniversary: true, households: [LINKED_HOUSEHOLD.family], children: false },
  { op: "refresh", name: "refresh-children", first: false, copies: true, anniversary: true, households: [LINKED_HOUSEHOLD.family], children: true },
  { op: "photos", people: [ADDED_CHILD] },
  // The directory in a church that shows birthdays live: everyone linked whose birthday is still the church's.
  { op: "live", name: "live-birthdays", people: LINKED.filter((key) => key !== OWN_BIRTHDAY), families: [] },
  // The same list with someone who has joined and not finished setup among the unlinked.
  { op: "suggest", lastNames: [...lastNamesOf(EVERYONE.filter((key) => !LINKED.includes(key))), NEWCOMER.lastName] },
  { op: "destinations" },
  { op: "checkDestination" },
  { op: "send", person: NEWCOMER },
  { op: "wrongKey" },
];
