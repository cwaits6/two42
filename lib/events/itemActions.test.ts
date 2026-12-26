import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { code?: string; details?: string } | null };
let answer: Answer | "throws";
let calls: [string, unknown][];
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (fn: string, args: unknown) => {
      calls.push([fn, args]);
      if (answer === "throws") throw new TypeError("Failed to fetch");
      return answer;
    },
  }),
}));

const actions = await import("./itemActions");

const DATE = { eventId: "s1", date: "2031-11-02" };
const refused = (code: string, details?: string): Answer => ({ data: null, error: { code, details } });

beforeEach(() => {
  answer = { data: null, error: null };
  calls = [];
  logError.mockClear();
});

describe("item actions", () => {
  it("calls one database function for each change, with the date an answer would use", async () => {
    await actions.addItem(DATE, { name: "Dessert", needed: 2, everyDate: true });
    await actions.addItem(DATE, { name: "Chips", needed: 1, everyDate: false, forHousehold: true, note: "Salsa too" });
    await actions.changeItem("i1", DATE.date, { name: "Cake", needed: 3, everyDate: false });
    await actions.deleteItem("i1", DATE.date, true, 0);
    await actions.signUpForItem("i1", DATE.date, true, "Lasagna");
    await actions.setSignUpNote("u1", "");
    await actions.removeSignUp("u1");
    await actions.assignItem("i1", DATE.date, "p1");
    await actions.setMembersAddItems("s1", true);
    expect(calls).toEqual([
      ["event_item_add", { _event_id: "s1", _date: "2031-11-02", _name: "Dessert", _needed: 2, _every_date: true, _for_household: false, _note: "" }],
      ["event_item_add", { _event_id: "s1", _date: "2031-11-02", _name: "Chips", _needed: 1, _every_date: false, _for_household: true, _note: "Salsa too" }],
      ["event_item_change", { _item_id: "i1", _date: "2031-11-02", _name: "Cake", _needed: 3, _every_date: false }],
      ["event_item_delete", { _item_id: "i1", _date: "2031-11-02", _every_date: true, _seen: 0 }],
      ["event_item_sign_up", { _item_id: "i1", _date: "2031-11-02", _for_household: true, _note: "Lasagna" }],
      ["event_item_note_set", { _signup_id: "u1", _note: "" }],
      ["event_item_signup_remove", { _signup_id: "u1" }],
      ["event_item_assign", { _item_id: "i1", _date: "2031-11-02", _profile_id: "p1" }],
      ["event_members_add_items_set", { _event_id: "s1", _on: true }],
    ]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("says nothing when it saved", async () => {
    expect(await actions.signUpForItem("i1", DATE.date, false, "")).toEqual({ failure: null });
  });

  it("says why the database refused, naming a date as the page does", async () => {
    answer = refused("IT001");
    expect((await actions.signUpForItem("i1", DATE.date, false, "")).failure).toBe("That one just filled up.");
    answer = refused("IT003");
    expect((await actions.removeSignUp("u1")).failure).toBe("This list can't change now.");
    answer = refused("IT002", '{"count": 2, "date": null}');
    expect((await actions.changeItem("i1", DATE.date, { name: "Dessert", needed: 1, everyDate: false })).failure).toBe(
      "2 already signed up. Remove one first.",
    );
    answer = refused("IT002", '{"count": 2, "date": "2031-11-09"}');
    expect((await actions.changeItem("i1", DATE.date, { name: "Dessert", needed: 1, everyDate: true })).failure).toBe(
      "2 already signed up on Sunday, November 9, 2031. Remove one first.",
    );
    expect(logError).not.toHaveBeenCalled();
  });

  it("says it couldn't save for anything else, a request that never arrived included, and logs ids alone", async () => {
    answer = refused("42501");
    expect((await actions.assignItem("i1", DATE.date, "p1")).failure).toBe("Couldn't save. Try again.");
    expect(logError.mock.calls[0][2]).toEqual({ step: "event_item_assign", ids: { item: "i1", profile: "p1" } });
    answer = "throws";
    expect((await actions.deleteItem("i1", DATE.date, false, 0)).failure).toBe("Couldn't save. Try again.");
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("counts the sign-ups a delete would take, or says it couldn't", async () => {
    answer = { data: 3, error: null };
    expect(await actions.countItemSignUps("i1", DATE.date, true)).toBe(3);
    expect(calls).toEqual([["event_item_signup_count", { _item_id: "i1", _date: "2031-11-02", _every_date: true }]]);
    answer = refused("42501");
    expect(await actions.countItemSignUps("i1", DATE.date, false)).toBeNull();
  });

  it("loads who a host can assign, or says it couldn't", async () => {
    const people = [{ id: "p1", first_name: "Ruth", last_name: "Park", avatar_url: null, has_login: true }];
    answer = { data: people, error: null };
    expect(await actions.loadAssignChoices(DATE, "i1")).toEqual(people);
    expect(calls).toEqual([["event_item_assign_choices", { _event_id: "s1", _item_id: "i1", _date: "2031-11-02" }]]);
    answer = refused("57014");
    expect(await actions.loadAssignChoices(DATE, "i1")).toBeNull();
  });

  it("names a day as the event page does", () => {
    expect(actions.itemDayLabel("2031-11-02")).toBe("Sunday, November 2, 2031");
  });
});
