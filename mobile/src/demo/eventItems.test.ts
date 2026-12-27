import type { EventDetail } from "@/data/backend";
import type { Event, Viewer } from "@/data/types";
import { householdLabel, ITEMS_COPY, signUpChoices, signUpLabel, signUpsOf, takenLabel, type EventItemList } from "@/shared/eventItems";

import { createDemoBackend } from "./backend";
import { createDemoEventItems, type ItemMember, type SeededItem } from "./eventItems";
import { SEED_PASSWORD } from "./seedPeople";

const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";
const FAILED = { ok: false, message: ITEMS_COPY.saveFailed };
const CLOSED = { ok: false, message: ITEMS_COPY.closed };
const DONE = { ok: true };

const named = (list: EventItemList, name: string) => list.items.find((item) => item.name === name)!;
const on = (list: EventItemList, name: string) => signUpsOf(list, named(list, name).id).map((s) => [signUpLabel(s), s.note]);

describe("the demo's two dinners", () => {
  async function signedIn(email: string, backend = createDemoBackend()) {
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer()) as Viewer };
  }
  async function dinner({ backend, viewer }: Awaited<ReturnType<typeof signedIn>>, groupId: string, title: string) {
    const event = (await backend.upcomingEvents(viewer, groupId)).find((e) => e.title === title)!;
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: viewer.timeZone }).format(new Date(event.start_time));
    const read = async () => (await backend.eventItems(event.id, date))!;
    return { id: event.id, date, read };
  }

  it("shows a host every name and note, and how many are still needed", async () => {
    const zoe = await signedIn("zoe.dummyfield@example.test");
    const list = await (await dinner(zoe, GROUP_B, "Harvest Dinner")).read();
    expect(list).toMatchObject({ can_change: true, is_host: true, repeats: false, members_add_items: false, sees_names: true });
    expect(list.items.map((item) => [item.name, takenLabel(item), item.can_edit])).toEqual([
      ["Main dish", "1 of 2", true],
      ["Dessert", "Full", true],
      ["Setup crew", "1 of 3", true],
    ]);
    expect(on(list, "Main dish")).toEqual([["Loremsworth", "Chili"]]);
    expect(on(list, "Dessert")).toEqual([["Ruth Fixtureton", "Apple pie"]]);
    expect(signUpsOf(list, named(list, "Setup crew").id)).toEqual([expect.objectContaining({ first_name: "Isaac", is_assigned: true })]);
    expect(householdLabel(list.my_household!)).toBe("Dummyfield");
  });

  it("counts a household once, lets anyone in it change it, and fills up", async () => {
    const zoe = await signedIn("zoe.dummyfield@example.test");
    const { date, read } = await dinner(zoe, GROUP_B, "Harvest Dinner");
    const crew = named(await read(), "Setup crew").id;
    expect(await zoe.backend.signUpForItem(crew, date, { forHousehold: true, note: " Tables " })).toEqual(DONE);
    expect(await zoe.backend.signUpForItem(crew, date, { forHousehold: true, note: "Again" })).toEqual(DONE);
    expect(on(await read(), "Setup crew")).toEqual([["Isaac Seedly", null], ["Dummyfield", "Tables"]]);

    await signedIn("caleb.dummyfield@example.test", zoe.backend);
    const asCaleb = await read();
    const ours = signUpsOf(asCaleb, crew).find((s) => s.is_ours)!;
    expect(signUpChoices(asCaleb, named(asCaleb, "Setup crew"))).toEqual({ canSignUp: true, household: null, startsOn: "me" });
    expect(await zoe.backend.setItemNote(ours.id, "Chairs")).toEqual(DONE);
    expect(await zoe.backend.signUpForItem(crew, date, { forHousehold: false, note: "" })).toEqual(DONE);
    const full = await read();
    expect(takenLabel(named(full, "Setup crew"))).toBe("Full");
    expect(signUpChoices(full, named(full, "Setup crew")).canSignUp).toBe(false);

    await signedIn("henry.mockingham@example.test", zoe.backend);
    expect(await zoe.backend.signUpForItem(crew, date, { forHousehold: false, note: "" })).toEqual({ ok: false, message: ITEMS_COPY.filled });
    expect(await zoe.backend.setItemNote(ours.id, "Mine now")).toEqual(FAILED);
    expect(await zoe.backend.removeItemSignUp(ours.id)).toEqual(FAILED);

    await signedIn("caleb.dummyfield@example.test", zoe.backend);
    expect(await zoe.backend.removeItemSignUp(ours.id)).toEqual(DONE);
    expect(on(await read(), "Setup crew")).toEqual([["Isaac Seedly", null], ["Caleb Dummyfield", null]]);
  });

  it("lets a member sign up, change their note and give the item back, and nothing a host does", async () => {
    const henry = await signedIn("henry.mockingham@example.test");
    const { id, date, read } = await dinner(henry, GROUP_A, "Potluck Dinner");
    const first = await read();
    expect(first).toMatchObject({ can_change: true, is_host: false, sees_names: true });
    expect(first.items.every((item) => !item.can_edit)).toBe(true);
    expect(signUpChoices(first, named(first, "Main dish"))).toEqual({ canSignUp: true, household: "Mockingham", startsOn: "household" });
    const dish = named(first, "Main dish").id;
    expect(await henry.backend.signUpForItem(dish, date, { forHousehold: false, note: "Lasagna" })).toEqual(DONE);
    const mine = signUpsOf(await read(), dish).find((s) => s.is_mine)!;
    expect(await henry.backend.setItemNote(mine.id, "")).toEqual(DONE);
    expect(on(await read(), "Main dish")).toEqual([["Sampleton", "Chili"], ["Henry Mockingham", null]]);
    expect(await henry.backend.removeItemSignUp(mine.id)).toEqual(DONE);
    expect(takenLabel(named(await read(), "Main dish"))).toBe("1 of 2");

    const theirs = signUpsOf(first, named(first, "Dessert").id)[0];
    expect(await henry.backend.removeItemSignUp(theirs.id)).toEqual(FAILED);
    expect(await henry.backend.addEventItem(id, date, { name: "Chips", needed: 1, everyDate: false })).toMatchObject(FAILED);
    expect(await henry.backend.changeEventItem(dish, date, { name: "Mains", needed: 2, everyDate: false })).toEqual(FAILED);
    expect(await henry.backend.deleteEventItem(dish, date, false, 9)).toEqual(FAILED);
    expect(await henry.backend.assignItem(dish, date, henry.viewer.userId)).toEqual(FAILED);
    expect(await henry.backend.setMembersAddItems(id, true)).toEqual(FAILED);
    expect(await henry.backend.assignChoices(id, dish, date)).toEqual([]);
    await expect(henry.backend.itemSignUpCount(dish, date, false)).rejects.toThrow();
  });

  it("lets a host add, change, assign and delete an item", async () => {
    const zoe = await signedIn("zoe.dummyfield@example.test");
    const { id, date, read } = await dinner(zoe, GROUP_B, "Harvest Dinner");
    expect(await zoe.backend.addEventItem(id, date, { name: " Ice ", needed: 2, everyDate: true })).toEqual(DONE);
    const ice = named(await read(), "Ice");
    expect(ice).toMatchObject({ needed: 2, taken: 0, is_every_date: false, is_member_added: false });
    expect(await zoe.backend.changeEventItem(ice.id, date, { name: "Ice and cups", needed: 1, everyDate: false })).toEqual(DONE);
    const choices = await zoe.backend.assignChoices(id, ice.id, date);
    const ruth = choices.find((p) => p.first_name === "Ruth")!;
    expect(ruth.has_login).toBe(true);
    expect(await zoe.backend.assignItem(ice.id, date, ruth.id)).toEqual(DONE);
    expect(await zoe.backend.assignItem(ice.id, date, ruth.id)).toEqual(DONE);
    expect((await zoe.backend.assignChoices(id, ice.id, date)).some((p) => p.id === ruth.id)).toBe(false);
    const assigned = signUpsOf(await read(), ice.id);
    expect(assigned).toEqual([expect.objectContaining({ first_name: "Ruth", is_assigned: true, is_mine: false })]);
    expect(await zoe.backend.setItemNote(assigned[0].id, "Two bags")).toEqual(FAILED);
    expect(await zoe.backend.itemSignUpCount(ice.id, date, false)).toBe(1);
    // Nobody confirmed the one sign-up it has.
    expect(await zoe.backend.deleteEventItem(ice.id, date, false, 0)).toEqual(FAILED);
    expect(await zoe.backend.deleteEventItem(ice.id, date, false, 1)).toEqual(DONE);
    expect((await read()).items.map((item) => item.name)).toEqual(["Main dish", "Dessert", "Setup crew"]);
    expect(await zoe.backend.removeItemSignUp(assigned[0].id)).toEqual(DONE);
  });

  it("removes only its own sign-up when the same removal arrives twice", async () => {
    const zoe = await signedIn("zoe.dummyfield@example.test");
    const { id, date, read } = await dinner(zoe, GROUP_B, "Harvest Dinner");
    expect(await zoe.backend.addEventItem(id, date, { name: "Ice", needed: 2, everyDate: false })).toEqual(DONE);
    const ice = named(await read(), "Ice");
    expect(await zoe.backend.signUpForItem(ice.id, date, { forHousehold: false, note: "" })).toEqual(DONE);
    const [first] = signUpsOf(await read(), ice.id);
    const ruth = (await zoe.backend.assignChoices(id, ice.id, date)).find((p) => p.first_name === "Ruth")!;
    expect(await zoe.backend.assignItem(ice.id, date, ruth.id)).toEqual(DONE);
    expect(await Promise.all([zoe.backend.removeItemSignUp(first.id), zoe.backend.removeItemSignUp(first.id)])).toEqual([DONE, DONE]);
    expect(signUpsOf(await read(), ice.id)).toEqual([expect.objectContaining({ first_name: "Ruth" })]);
  });

  it("takes a deleted account's own sign-ups, and their household's when nobody else is in it", async () => {
    const ruth = await signedIn("ruth.fixtureton@example.test");
    const { date, read } = await dinner(ruth, GROUP_B, "Harvest Dinner");
    expect(await ruth.backend.signUpForItem(named(await read(), "Setup crew").id, date, { forHousehold: true, note: "" })).toEqual(DONE);
    expect(await ruth.backend.deleteOwnAccount()).toMatchObject({ kind: "deleted" });
    await signedIn("zoe.dummyfield@example.test", ruth.backend);
    const list = await read();
    expect(on(list, "Dessert")).toEqual([]);
    expect(on(list, "Setup crew")).toEqual([["Isaac Seedly", null]]);
    expect(on(list, "Main dish")).toEqual([["Loremsworth", "Chili"]]);
  });
});

describe("the list's rules", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const day = (n: number) => `2031-11-${String(n).padStart(2, "0")}`;
  const person = (id: string, first: string, family: string | null, relationship: ItemMember["relationship"] = "primary"): ItemMember => ({
    id,
    first_name: first,
    last_name: "Tester",
    preferred_name: null,
    suffix: null,
    avatar_url: null,
    family_id: family,
    relationship,
    is_unlisted: false,
    has_login: id !== "gus",
  });
  const PEOPLE = [
    person("ann", "Ann", "f1"),
    person("bob", "Bob", "f1", "spouse"),
    person("kid", "Kit", "f1", "child"),
    person("cat", "Cat", null),
    person("dan", "Dan", "f2"),
    person("gus", "Gus", "f3"),
  ];
  const HOUSEHOLDS: Record<string, string> = { f1: "Smith Family", f2: "smith family ", f3: "Jones" };

  function fixture({ seeded = [], names = false }: { seeded?: SeededItem[]; names?: boolean } = {}) {
    const who = { me: "ann", now: Date.parse(`${day(2)}T00:00:00Z`) };
    const cancelled = new Set<string>();
    const series = { id: "s1", group_id: "g1", series_id: null, recurrence_frequency: "weekly", show_attendee_list: names } as Event;
    const once = { id: "o1", group_id: "g1", series_id: null, recurrence_frequency: null, show_attendee_list: names } as Event;
    const { backend: items, forget } = createDemoEventItems({
      events: [series, once],
      seeded,
      me: () => who.me,
      detail: async (event, date) =>
        ({
          event: {
            ...event,
            start_time: `${date}T18:00:00Z`,
            end_time: `${date}T20:00:00Z`,
            is_cancelled: false,
            date_cancelled_at: cancelled.has(date) ? `${day(1)}T00:00:00Z` : null,
            event_cancelled_at: null,
          },
          access: { canEdit: who.me === "ann", canDelete: who.me === "ann" },
        }) as EventDetail,
      hosts: async () => who.me === "ann",
      members: () => PEOPLE,
      householdName: (id) => HOUSEHOLDS[id] ?? null,
      now: () => who.now,
    });
    const as = (id: string) => ((who.me = id), items);
    return { items, who, as, cancelled, forget, read: async (n: number, eventId = "s1") => (await items.eventItems(eventId, day(n)))! };
  }
  const coffee = (signUps: SeededItem["signUps"] = []): SeededItem => ({ id: "coffee", eventId: "s1", date: null, name: "Coffee", needed: 2, signUps });
  const own = (id: string, n: number, profileId: string) => ({ id, date: day(n), profileId, signedUpBy: profileId });

  it("gives nothing to someone outside the group", async () => {
    const { as } = fixture({ seeded: [coffee()] });
    expect(await as("zed").eventItems("s1", day(9))).toBeNull();
    expect(await as("zed").signUpForItem("coffee", day(9), { forHousehold: false, note: "" })).toEqual(FAILED);
  });

  it("shows a member who sees only counts their own sign-ups and their household's, and no others", async () => {
    const { as, read } = fixture({
      seeded: [coffee([own("u1", 9, "cat"), { id: "u2", date: day(9), familyId: "f1", note: "Decaf", signedUpBy: "bob" }])],
    });
    as("dan");
    const forDan = await read(9);
    expect(forDan).toMatchObject({ sees_names: false, is_host: false, signups: [] });
    expect(forDan.items[0]).toMatchObject({ taken: 2, needed: 2 });
    as("bob");
    expect((await read(9)).signups).toEqual([expect.objectContaining({ id: "u2", is_ours: true, note: "Decaf" })]);
    as("cat");
    expect((await read(9)).signups).toEqual([expect.objectContaining({ id: "u1", is_mine: true, first_name: "Cat" })]);
    as("ann");
    expect((await read(9)).signups).toHaveLength(2);
  });

  it("names a household with its adults in the group only when another household shares the name", async () => {
    const { as, read } = fixture({
      seeded: [
        coffee([
          { id: "u1", date: day(9), familyId: "f1", signedUpBy: "bob" },
          { id: "u3", date: day(9), familyId: "f3", signedUpBy: "gus" },
        ]),
      ],
    });
    const list = await read(9);
    expect(list.signups.map(signUpLabel)).toEqual(["Smith Family (Ann and Bob)", "Jones"]);
    expect(list.signups[0].household).toMatchObject({ is_shared_name: true, adults: ["Ann", "Bob"], signer: "Bob" });
    as("dan");
    expect(householdLabel((await read(9)).my_household!)).toBe("smith family  (Dan)");
  });

  it("only reads a date that has ended or is cancelled", async () => {
    const { items, who, cancelled, read } = fixture({ seeded: [coffee([own("u1", 9, "ann")])] });
    cancelled.add(day(9));
    expect(await read(9)).toMatchObject({ can_change: false, items: [expect.objectContaining({ can_edit: false, taken: 1 })] });
    expect(await items.signUpForItem("coffee", day(9), { forHousehold: true, note: "" })).toEqual(CLOSED);
    expect(await items.setItemNote("u1", "Late")).toEqual(CLOSED);
    expect(await items.removeItemSignUp("u1")).toEqual(CLOSED);
    expect(await items.addEventItem("s1", day(9), { name: "Cake", needed: 1, everyDate: false })).toMatchObject(CLOSED);
    expect(await items.changeEventItem("coffee", day(9), { name: "Tea", needed: 2, everyDate: false })).toEqual(CLOSED);
    expect(await items.deleteEventItem("coffee", day(9), false, 9)).toEqual(CLOSED);
    expect(await items.assignItem("coffee", day(9), "cat")).toEqual(CLOSED);
    cancelled.clear();
    expect((await read(9)).can_change).toBe(true);
    who.now += 30 * DAY;
    expect(await read(9)).toMatchObject({ can_change: false, signups: [expect.objectContaining({ id: "u1" })] });
    expect(await items.removeItemSignUp("u1")).toEqual(CLOSED);
  });

  it("puts an every-date item on each date with its own sign-ups, and a this-date item on one", async () => {
    const { items, as, read } = fixture();
    expect(await items.addEventItem("s1", day(9), { name: "Coffee", needed: 2, everyDate: true })).toEqual(DONE);
    expect(await items.addEventItem("s1", day(9), { name: "Cake", needed: 1, everyDate: false })).toEqual(DONE);
    expect((await read(9)).items.map((item) => [item.name, item.is_every_date])).toEqual([["Coffee", true], ["Cake", false]]);
    expect((await read(16)).items.map((item) => item.name)).toEqual(["Coffee"]);
    expect(await read(9)).toMatchObject({ repeats: true });
    const id = (await read(9)).items[0].id;
    expect(await as("cat").signUpForItem(id, day(9), { forHousehold: false, note: "" })).toEqual(DONE);
    expect(await as("cat").signUpForItem(id, day(9), { forHousehold: true, note: "" })).toEqual(FAILED);
    expect((await read(9)).items[0].taken).toBe(1);
    expect((await read(16)).items[0].taken).toBe(0);
    // An item added to every date of an event that happens once is that date's.
    expect(await as("ann").addEventItem("o1", day(9), { name: "Cups", needed: 1, everyDate: true })).toEqual(DONE);
    expect((await read(9, "o1")).items).toEqual([expect.objectContaining({ name: "Cups", is_every_date: false })]);
  });

  it("changes one date on its own, or every date that has not ended and is not on its own", async () => {
    const { items, who, read } = fixture({ seeded: [coffee([own("u0", 2, "cat"), own("u1", 9, "cat"), own("u2", 9, "dan"), own("u3", 16, "cat")])] });
    who.now = Date.parse(`${day(5)}T00:00:00Z`);
    expect(await items.changeEventItem("coffee", day(9), { name: "Coffee", needed: 1, everyDate: false })).toEqual({
      ok: false,
      message: "2 already signed up. Remove one first.",
    });
    expect(await items.changeEventItem("coffee", day(9), { name: "Coffee", needed: 1, everyDate: true })).toEqual({
      ok: false,
      message: "2 already signed up on Sunday, November 9, 2031. Remove one first.",
    });
    expect(await items.changeEventItem("coffee", day(9), { name: "Decaf", needed: 3, everyDate: false })).toEqual(DONE);
    expect((await read(9)).items[0]).toMatchObject({ name: "Decaf", needed: 3, is_own_date: true, taken: 2 });
    expect((await read(16)).items[0]).toMatchObject({ name: "Coffee", needed: 2, is_own_date: false });

    expect(await items.changeEventItem("coffee", day(16), { name: "Tea", needed: 1, everyDate: true })).toEqual(DONE);
    expect((await read(16)).items[0]).toMatchObject({ name: "Tea", needed: 1, taken: 1 });
    expect((await read(23)).items[0]).toMatchObject({ name: "Tea", taken: 0 });
    expect((await read(9)).items[0]).toMatchObject({ name: "Decaf", needed: 3 });
    // The date that had ended keeps the item as it was, with its sign-up.
    expect(await read(2)).toMatchObject({ items: [expect.objectContaining({ name: "Coffee", needed: 2, taken: 1 })], signups: [expect.objectContaining({ id: "u0" })] });
  });

  it("deletes from one date, or from every date that has not ended", async () => {
    const { items, who, read } = fixture({ seeded: [coffee([own("u0", 2, "cat"), own("u1", 9, "cat"), own("u3", 16, "cat")])] });
    who.now = Date.parse(`${day(5)}T00:00:00Z`);
    expect(await items.itemSignUpCount("coffee", day(9), false)).toBe(1);
    expect(await items.itemSignUpCount("coffee", day(9), true)).toBe(2);
    expect(await items.deleteEventItem("coffee", day(9), false, 9)).toEqual(DONE);
    expect((await read(9)).items).toEqual([]);
    expect((await read(16)).items[0]).toMatchObject({ name: "Coffee", taken: 1 });
    expect(await items.changeEventItem("coffee", day(16), { name: "Tea", needed: 2, everyDate: true })).toEqual(DONE);
    expect((await read(9)).items).toEqual([]);

    expect(await items.deleteEventItem("coffee", day(16), true, 9)).toEqual(DONE);
    expect((await read(16)).items).toEqual([]);
    expect((await read(23)).items).toEqual([]);
    expect(await read(2)).toMatchObject({ items: [expect.objectContaining({ name: "Coffee", taken: 1 })] });
  });

  it("lets members add their own items only while the switch is on, and change them while nobody else is on them", async () => {
    const { items, as, read } = fixture({ names: true });
    const chips = { name: "Chips", needed: 1, everyDate: true, forHousehold: true, note: "Salsa too" };
    expect(await as("bob").addEventItem("s1", day(9), chips)).toMatchObject(FAILED);
    expect(await as("bob").setMembersAddItems("s1", true)).toEqual(FAILED);
    expect(await as("ann").setMembersAddItems("s1", true)).toEqual(DONE);
    expect(await as("cat").addEventItem("s1", day(9), chips)).toMatchObject(FAILED);
    expect((await read(9)).items).toEqual([]);
    expect(await as("bob").addEventItem("s1", day(9), { ...chips, needed: 2 })).toMatchObject(FAILED);
    expect(await as("bob").addEventItem("s1", day(9), chips)).toEqual(DONE);

    const list = await read(9);
    expect(list).toMatchObject({ members_add_items: true });
    expect(list.items).toEqual([expect.objectContaining({ name: "Chips", needed: 1, taken: 1, is_member_added: true, is_every_date: false, can_edit: true })]);
    expect(list.signups).toEqual([expect.objectContaining({ is_ours: true, note: "Salsa too", profile_id: null })]);
    expect((await read(16)).items).toEqual([]);
    const id = list.items[0].id;
    expect(await items.changeEventItem(id, day(9), { name: "Chips and dip", needed: 2, everyDate: false })).toEqual(FAILED);
    expect(await items.changeEventItem(id, day(9), { name: "Chips and dip", needed: 1, everyDate: false })).toEqual(DONE);
    expect(await items.itemSignUpCount(id, day(9), false)).toBe(1);
    // The rest of the household cannot change it.
    expect((await as("kid").eventItems("s1", day(9)))!.items[0].can_edit).toBe(false);

    expect(await as("ann").changeEventItem(id, day(9), { name: "Chips and dip", needed: 2, everyDate: false })).toEqual(DONE);
    expect(await as("ann").assignItem(id, day(9), "gus")).toEqual(DONE);
    expect((await as("ann").assignChoices("s1", id, day(9))).map((p) => [p.id, p.has_login])).not.toContainEqual(["gus", false]);
    expect((await as("bob").eventItems("s1", day(9)))!.items[0].can_edit).toBe(false);
    expect(await as("bob").deleteEventItem(id, day(9), false, 9)).toEqual(FAILED);
    expect(await as("ann").setMembersAddItems("s1", false)).toEqual(DONE);
    expect((await read(9)).items).toHaveLength(1);
    expect(await as("ann").deleteEventItem(id, day(9), false, 9)).toEqual(DONE);
  });

  it("forgets a deleted account's sign-ups, their household's when they were its last person, and keeps what they added", async () => {
    const { as, forget, read } = fixture({
      names: true,
      seeded: [coffee([own("u1", 9, "dan"), { id: "u2", date: day(9), familyId: "f2", signedUpBy: "dan" }, { id: "u3", date: day(16), familyId: "f1", signedUpBy: "bob" }])],
    });
    await as("ann").setMembersAddItems("s1", true);
    expect(await as("dan").addEventItem("s1", day(16), { name: "Chips", needed: 1, everyDate: false, forHousehold: false })).toEqual(DONE);
    forget("dan", "f2");
    forget("bob", null);
    as("ann");
    expect((await read(9)).signups).toEqual([]);
    expect((await read(16)).items.map((item) => [item.name, item.taken])).toEqual([["Coffee", 1], ["Chips", 0]]);
  });

  it("refuses a name or a note that is not one line of 60 characters", async () => {
    const { items } = fixture({ seeded: [coffee([own("u1", 9, "ann")])] });
    expect(await items.addEventItem("s1", day(9), { name: " ", needed: 1, everyDate: false })).toMatchObject(FAILED);
    expect(await items.addEventItem("s1", day(9), { name: "Cake", needed: 100, everyDate: false })).toMatchObject(FAILED);
    expect(await items.setItemNote("u1", "x".repeat(61))).toEqual(FAILED);
    expect(await items.setItemNote("u1", "two\nlines")).toEqual(FAILED);
  });
});
