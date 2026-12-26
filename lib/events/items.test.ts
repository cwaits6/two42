import { describe, expect, it } from "vitest";
import {
  addChoiceHousehold,
  asksWhichDates,
  canAddItem,
  deleteConfirmText,
  deleteWhichText,
  emptyText,
  householdLabel,
  isFull,
  itemName,
  itemNeeded,
  itemNote,
  itemRefusal,
  ITEMS_COPY,
  openLabel,
  searchAssignChoices,
  showsList,
  signUpChoices,
  signUpLabel,
  signUpsOf,
  takenLabel,
  takeOffLabel,
  type AssignChoice,
  type EventItem,
  type EventItemList,
  type ItemHousehold,
  type ItemSignUp,
} from "./items";

const household = (over: Partial<ItemHousehold> = {}): ItemHousehold => ({
  id: "f1",
  name: "Smith Family",
  is_shared_name: false,
  adults: ["Robert", "Margaret"],
  signer: "Robert",
  ...over,
});

const item = (over: Partial<EventItem> = {}): EventItem => ({
  id: "i1",
  name: "Main dish",
  needed: 3,
  taken: 0,
  is_every_date: false,
  is_own_date: false,
  is_member_added: false,
  can_edit: false,
  ...over,
});

const signUp = (over: Partial<ItemSignUp> = {}): ItemSignUp => ({
  id: "u1",
  item_id: "i1",
  profile_id: "p1",
  first_name: "Ruth",
  last_name: "Park",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  household: null,
  note: null,
  is_mine: false,
  is_ours: false,
  is_assigned: false,
  ...over,
});

const list = (over: Partial<EventItemList> = {}): EventItemList => ({
  can_change: true,
  is_host: false,
  repeats: false,
  members_add_items: false,
  sees_names: true,
  my_household: null,
  items: [item()],
  signups: [],
  ...over,
});

const OURS = signUp({ id: "u2", profile_id: null, first_name: null, last_name: null, household: household(), is_ours: true });
const MINE = signUp({ id: "u3", is_mine: true });

describe("what was typed", () => {
  it("keeps an item's name trimmed, and takes none that is empty, too long or more than one line", () => {
    expect(itemName("  Dessert ")).toBe("Dessert");
    expect(itemName("   ")).toBeNull();
    expect(itemName("a".repeat(60))).toHaveLength(60);
    expect(itemName("a".repeat(61))).toBeNull();
    expect(itemName("Main\ndish")).toBeNull();
    // Counted by character, as the database counts.
    expect(itemName("🍰".repeat(60))).not.toBeNull();
  });

  it("takes an empty note as none, and no note that is too long or more than one line", () => {
    expect(itemNote("  Lasagna ")).toBe("Lasagna");
    expect(itemNote("  ")).toBe("");
    expect(itemNote("a".repeat(61))).toBeNull();
    expect(itemNote("one\rtwo")).toBeNull();
  });

  it("takes a whole number needed from 1 to 99", () => {
    expect(itemNeeded("1")).toBe(1);
    expect(itemNeeded(" 99 ")).toBe(99);
    for (const value of ["0", "100", "", "2.5", "-1", "two", "1e1"]) expect(itemNeeded(value)).toBeNull();
  });
});

describe("householdLabel", () => {
  it("is the household's name exactly as stored when no other household shares it", () => {
    expect(householdLabel(household())).toBe("Smith Family");
    expect(householdLabel(household({ name: "Jones" }))).toBe("Jones");
    expect(householdLabel(household({ name: "The Parks'" }))).toBe("The Parks'");
  });

  it("adds the adults' first names to a shared name: one, two, then three with a final and", () => {
    const shared = (adults: string[]) => householdLabel(household({ is_shared_name: true, adults }));
    expect(shared(["Robert"])).toBe("Smith Family (Robert)");
    expect(shared(["Robert", "Margaret"])).toBe("Smith Family (Robert and Margaret)");
    expect(shared(["Robert", "Margaret", "Anne"])).toBe("Smith Family (Robert, Margaret and Anne)");
  });

  it("falls back to who signed the household up, then to the name alone", () => {
    expect(householdLabel(household({ is_shared_name: true, adults: [], signer: "Anne" }))).toBe("Smith Family (Anne)");
    expect(householdLabel(household({ is_shared_name: true, adults: [], signer: null }))).toBe("Smith Family");
  });

  it("names a sign-up by its household, or by the person whose own it is", () => {
    expect(signUpLabel(OURS)).toBe("Smith Family");
    expect(signUpLabel(signUp({ preferred_name: "Ruthie" }))).toBe("Ruthie Park");
  });
});

describe("counts", () => {
  it("says how many of the number needed are taken, and Full when no more are", () => {
    expect(takenLabel({ taken: 1, needed: 2 })).toBe("1 of 2");
    expect(takenLabel({ taken: 0, needed: 1 })).toBe("0 of 1");
    expect(takenLabel({ taken: 2, needed: 2 })).toBe("Full");
    expect(isFull({ taken: 3, needed: 2 })).toBe(true);
  });

  it("counts the items still open, says when all are covered, and nothing of an empty list", () => {
    const open = { taken: 0, needed: 1 };
    const full = { taken: 1, needed: 1 };
    expect(openLabel([open, open, full])).toBe("2 still open");
    expect(openLabel([open])).toBe("1 still open");
    expect(openLabel([full, full])).toBe("Everything is covered.");
    expect(openLabel([])).toBeNull();
  });

  it("finds an item's own sign-ups", () => {
    const other = signUp({ id: "u9", item_id: "i2" });
    expect(signUpsOf(list({ signups: [MINE, other] }), "i1")).toEqual([MINE]);
  });
});

describe("who sees the list and can add to it", () => {
  it("lets a host add, and a member only while members can", () => {
    expect(canAddItem(list({ is_host: true }))).toBe(true);
    expect(canAddItem(list())).toBe(false);
    expect(canAddItem(list({ members_add_items: true }))).toBe(true);
    expect(canAddItem(list({ is_host: true, can_change: false }))).toBe(false);
  });

  it("shows no section for an empty list nobody here can add to, or for no list", () => {
    expect(showsList(null)).toBe(false);
    expect(showsList(list({ items: [] }))).toBe(false);
    expect(showsList(list({ items: [], members_add_items: true }))).toBe(true);
    expect(showsList(list({ items: [], is_host: true }))).toBe(true);
    expect(showsList(list({ can_change: false }))).toBe(true);
  });

  it("tells a host and a member what an empty list is for", () => {
    expect(emptyText(list({ is_host: true }))).toBe("Nothing on the list yet. Add what people should bring or do.");
    expect(emptyText(list({ members_add_items: true }))).toBe("Nothing on the list yet. Add what you're bringing.");
  });
});

describe("signUpChoices", () => {
  it("gives a member with no household no choice", () => {
    expect(signUpChoices(list(), item())).toEqual({ canSignUp: true, household: null, startsOn: "me" });
  });

  it("starts a member on their household while it is not on the item, under the list's own name for it", () => {
    const mine = household({ is_shared_name: true });
    expect(signUpChoices(list({ my_household: mine }), item())).toEqual({
      canSignUp: true,
      household: "Smith Family (Robert and Margaret)",
      startsOn: "household",
    });
    expect(addChoiceHousehold(list({ my_household: mine }))).toBe("Smith Family (Robert and Margaret)");
    expect(addChoiceHousehold(list())).toBeNull();
  });

  it("offers no household once it is on the item, and still lets the member sign up as themself", () => {
    const held = list({ my_household: household(), signups: [OURS], items: [item({ taken: 1 })] });
    expect(signUpChoices(held, held.items[0])).toEqual({ canSignUp: true, household: null, startsOn: "me" });
  });

  it("offers no Sign up to someone on the item in their own name", () => {
    const held = list({ my_household: household(), signups: [OURS, MINE], items: [item({ taken: 2 })] });
    expect(signUpChoices(held, held.items[0]).canSignUp).toBe(false);
    // Their own name alone: the household can still be signed up.
    const own = list({ my_household: household(), signups: [MINE], items: [item({ taken: 1 })] });
    expect(signUpChoices(own, own.items[0])).toMatchObject({ canSignUp: false, household: "Smith Family" });
  });

  it("offers no Sign up on a full item or on a list that can't change", () => {
    expect(signUpChoices(list(), item({ taken: 3 })).canSignUp).toBe(false);
    expect(signUpChoices(list({ can_change: false }), item()).canSignUp).toBe(false);
  });

  it("looks only at the sign-ups of the item asked about", () => {
    const elsewhere = list({ my_household: household(), signups: [{ ...OURS, item_id: "i2" }, { ...MINE, item_id: "i2" }] });
    expect(signUpChoices(elsewhere, item())).toEqual({ canSignUp: true, household: "Smith Family", startsOn: "household" });
  });

  it("names the button that takes a sign-up off by whose it is", () => {
    expect(takeOffLabel(MINE)).toBe("Take my name off");
    expect(takeOffLabel(OURS)).toBe("Take us off");
  });
});

describe("which dates", () => {
  it("asks only about an every-date item, and about a change only while the date is not on its own", () => {
    expect(asksWhichDates(item(), "change")).toBe(false);
    expect(asksWhichDates(item(), "delete")).toBe(false);
    expect(asksWhichDates(item({ is_every_date: true }), "change")).toBe(true);
    expect(asksWhichDates(item({ is_every_date: true }), "delete")).toBe(true);
    expect(asksWhichDates(item({ is_every_date: true, is_own_date: true }), "change")).toBe(false);
    expect(asksWhichDates(item({ is_every_date: true, is_own_date: true }), "delete")).toBe(true);
  });

  it("asks before a delete only when there are sign-ups, counting one as one", () => {
    expect(deleteConfirmText(0, false)).toBeNull();
    expect(deleteConfirmText(0, true)).toBeNull();
    expect(deleteConfirmText(1, false)).toBe("It has 1 sign-up. Nobody will be told.");
    expect(deleteConfirmText(4, false)).toBe("It has 4 sign-ups. Nobody will be told.");
    expect(deleteConfirmText(1, true)).toBe("It has 1 sign-up on dates still to come. Nobody will be told.");
    expect(deleteConfirmText(4, true)).toBe("It has 4 sign-ups on dates still to come. Nobody will be told.");
  });

  it("names the date the page shows when it asks which dates to delete from", () => {
    expect(deleteWhichText("Sunday, November 2, 2031")).toBe(
      "This event repeats. Delete this item from only the Sunday, November 2, 2031 date, or from every date?",
    );
  });
});

describe("itemRefusal", () => {
  const label = (day: string) => `<${day}>`;

  it("says the item filled up, or that the list can't change", () => {
    expect(itemRefusal({ code: "IT001" }, label)).toBe("That one just filled up.");
    expect(itemRefusal({ code: "IT003" }, label)).toBe("This list can't change now.");
  });

  it("counts the sign-ups in the way of a lower number, naming the date for a change to every date", () => {
    expect(itemRefusal({ code: "IT002", details: '{"count": 2, "date": null}' }, label)).toBe(
      "2 already signed up. Remove one first.",
    );
    expect(itemRefusal({ code: "IT002", details: '{"count": 2, "date": "2031-11-02"}' }, label)).toBe(
      "2 already signed up on <2031-11-02>. Remove one first.",
    );
  });

  it("says it couldn't save for anything else, a refusal it can't read included", () => {
    expect(itemRefusal({ code: "IT002", details: "not json" }, label)).toBe(ITEMS_COPY.saveFailed);
    expect(itemRefusal({ code: "IT002", details: null }, label)).toBe(ITEMS_COPY.saveFailed);
    expect(itemRefusal({ code: "IT002", details: '{"date": "2031-11-02"}' }, label)).toBe(ITEMS_COPY.saveFailed);
    expect(itemRefusal({ code: "42501" }, label)).toBe("Couldn't save. Try again.");
    expect(itemRefusal({}, label)).toBe("Couldn't save. Try again.");
  });
});

describe("searchAssignChoices", () => {
  const person = (id: string, first: string, last: string, preferred: string | null = null): AssignChoice => ({
    id,
    first_name: first,
    last_name: last,
    preferred_name: preferred,
    suffix: null,
    avatar_url: null,
    has_login: true,
  });
  const PEOPLE = [person("p3", "Ruth", "Park"), person("p1", "Daniel", "Abara", "Danny"), person("p2", "Anne", "Smith")];
  const ids = (query: string) => searchAssignChoices(PEOPLE, query).map((p) => p.id);

  it("lists everyone in name order until something is typed", () => {
    expect(ids("")).toEqual(["p2", "p1", "p3"]);
    expect(ids("   ")).toEqual(["p2", "p1", "p3"]);
  });

  it("finds a member by any part of the name the list shows, in any case", () => {
    expect(ids("PARK")).toEqual(["p3"]);
    expect(ids(" danny a")).toEqual(["p1"]);
    expect(ids("an")).toEqual(["p2", "p1"]);
    // The list shows the name they go by.
    expect(ids("Daniel")).toEqual([]);
  });

  it("finds nobody for a name nobody has", () => {
    expect(ids("zzz")).toEqual([]);
  });
});
