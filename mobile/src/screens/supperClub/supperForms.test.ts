import { NO_ADDRESS } from "@/shared/hostingFields";

import {
  BRING_ITEMS,
  bringListSave,
  choiceOf,
  choicesInvalid,
  itemOf,
  NOTHING,
  OTHER as SOMETHING_ELSE,
  withChoice,
} from "./bringChoices";
import { webcalUrl } from "./calendarLink";
import { replyCounts } from "./supperPage";
import {
  choosePartner,
  hasErrors,
  ME,
  OTHER,
  partnerOf,
  signUpErrors,
  signUpInput,
  startForm,
  whoOptions,
  type SignUpSetup,
} from "./supperSignUp";

const setup: SignUpSetup = {
  rotationId: "r1",
  groupId: "g1",
  format: "same_table_rotating",
  household: [{ value: "u2", label: "Noah Sampleton" }],
  others: [{ value: "u3", label: "Mia Fakeworth" }],
  dates: [{ value: "d1", label: "Thursday" }],
  existing: null,
  prefill: { ...NO_ADDRESS, address_line1: "101 Example Street" },
  lastRotation: null,
};

describe("the sign-up form", () => {
  it("offers just me, each household member, then someone else", () => {
    expect(whoOptions(setup).map((o) => o.value)).toEqual([ME, "u2", OTHER]);
    expect(whoOptions({ household: [], others: [] }).map((o) => o.value)).toEqual([ME]);
  });

  it("starts from the household's address and signs up with whoever is chosen", () => {
    const form = startForm(setup);
    expect(form).toMatchObject({ who: ME, canHost: false, address: { address_line1: "101 Example Street" } });
    expect(partnerOf(form)).toBeNull();
    expect(partnerOf(choosePartner(setup, form, "u2", null))).toBe("u2");
    expect(partnerOf(choosePartner(setup, form, OTHER, "u3"))).toBe("u3");
  });

  it("keeps the member's edits when the partner already chosen is pressed again", () => {
    const last = { ...setup, lastRotation: { partnerId: "u2", canHost: true, seats: 6, kidsWelcome: false, accessNotes: "Side door", pets: "", address: null, foodNotes: "" } };
    const edited = { ...startForm(last), accessNotes: "Front door", foodNotes: "No nuts" };
    expect(edited.who).toBe("u2");
    expect(choosePartner(last, edited, "u2", null)).toBe(edited);
    expect(choosePartner(last, edited, ME, null).accessNotes).toBe("");
  });

  it("asks for a partner, seats and a street address before it saves", () => {
    const form = { ...startForm(setup), who: OTHER, canHost: true, seats: "", address: NO_ADDRESS };
    const errors = signUpErrors(setup, form);
    expect(errors.other).toBe("Choose who you're signing up with.");
    expect(errors.seats).toBeTruthy();
    expect(errors.line1).toBeTruthy();
    expect(hasErrors(errors)).toBe(true);
    expect(hasErrors(signUpErrors(setup, { ...form, canHost: false, other: "u3" }))).toBe(false);
  });

  it("sends the party a failed try already made instead of making another", () => {
    const form = { ...startForm(setup), canHost: true, preferred: "d1" };
    expect(signUpInput(setup, form, null)).toMatchObject({ rotationId: "r1", groupId: "g1", partyId: null, preferredDateId: "d1" });
    expect(signUpInput(setup, form, "p9").partyId).toBe("p9");
  });
});

describe("what guests bring", () => {
  it("keeps a stored item of the guest's own while the host edits its text", () => {
    const guest = { partyId: "p1", names: "The Lees", item: "Chips and dip" };
    expect(withChoice({}, guest, { text: "Chips" })).toEqual({ p1: { pick: SOMETHING_ELSE, text: "Chips" } });
    expect(withChoice({ p1: { pick: NOTHING, text: "" } }, guest, { pick: "Dessert" })).toEqual({
      p1: { pick: "Dessert", text: "" },
    });
  });

  const guests = [
    { partyId: "p1", names: "Ava and Noah", item: "Dessert" },
    { partyId: "p2", names: "Grace and Owen", item: "Chips and dip" },
    { partyId: "p3", names: "Mia", item: null },
  ];
  const list = { supper: { id: "s1", rotationId: "r1", groupId: "g1", tableId: "t1", label: "Thursday" }, guests };

  it("reads a stored item as one of the choices, something else, or nothing", () => {
    expect(BRING_ITEMS.at(-2)?.label).toBe("Something else");
    expect(choiceOf("Dessert")).toEqual({ pick: "Dessert", text: "" });
    expect(choiceOf("Chips and dip")).toEqual({ pick: SOMETHING_ELSE, text: "Chips and dip" });
    expect(choiceOf(null)).toEqual({ pick: NOTHING, text: "" });
    expect(itemOf({ pick: SOMETHING_ELSE, text: "  Ice  " })).toBe("Ice");
  });

  it("saves only what changed", () => {
    expect(bringListSave(list, {})).toMatchObject({ items: [], cleared: [] });
    const changed = { p1: { pick: NOTHING, text: "" }, p3: { pick: "Salad", text: "" } };
    expect(bringListSave(list, changed)).toEqual({
      supper: { id: "s1", rotationId: "r1", groupId: "g1", tableId: "t1" },
      items: [{ partyId: "p3", item: "Salad" }],
      cleared: ["p1"],
    });
  });

  it("leaves a guest the host did not set as the list has them", () => {
    const reread = { ...list, guests: guests.map((g) => (g.partyId === "p1" ? { ...g, item: "Bread" } : g)) };
    expect(bringListSave(reread, { p3: { pick: "Salad", text: "" } })).toMatchObject({
      items: [{ partyId: "p3", item: "Salad" }],
      cleared: [],
    });
  });

  it("won't save something else with nothing typed", () => {
    expect(choicesInvalid(guests, { p3: { pick: SOMETHING_ELSE, text: "  " } })).toBe(true);
    expect(choicesInvalid(guests, {})).toBe(false);
  });
});

it("counts the table's replies for the host", () => {
  const card = { atTable: [{ id: "a", name: "Ava Sampleton" }, { id: "b", name: "Noah Sampleton" }, { id: "c", name: "Mia Fakeworth" }] };
  expect(replyCounts(card, { a: "going", b: "not_going" })).toEqual({
    going: "1 going: Ava Sampleton",
    rest: "1 not going · 1 no reply yet",
  });
});

it("turns the calendar link into a subscription", () => {
  expect(webcalUrl("https://example.test/api/supper-club/feed.ics?token=t")).toBe(
    "webcal://example.test/api/supper-club/feed.ics?token=t",
  );
});
