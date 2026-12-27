import { logError } from "@/log";
import { ITEMS_COPY } from "@/shared/eventItems";

import { ReadError } from "./backend";
import { createSupabaseEventItems, itemDayLabel } from "./eventItems";
import { ok, recordingClient, refused, type Answer } from "./testing/recordingClient";

jest.mock("@/log", () => ({ logError: jest.fn(() => "REF12345") }));

const ITEM = "11111111-1111-4111-8111-111111111111";
const SIGN_UP = "22222222-2222-4222-8222-222222222222";
const DATE = "2031-11-02";

const withRpc = (rpc: Record<string, Answer> = {}) => {
  const { client, rpcs } = recordingClient({}, { rpc });
  return { items: createSupabaseEventItems(client), rpcs };
};
const failing = (code: string, details?: string): Answer => ({ data: null, error: { code, details } });

beforeEach(() => jest.mocked(logError).mockClear());

describe("reading", () => {
  it("reads one date's list, and gives null when it isn't the person's to see", async () => {
    const list = { can_change: true, items: [], signups: [] };
    const { items, rpcs } = withRpc({ event_items_list: ok(list) });
    expect(await items.eventItems("e1", DATE)).toEqual(list);
    expect(rpcs).toEqual([["event_items_list", { _event_id: "e1", _date: DATE }]]);
    expect(await withRpc().items.eventItems("e1", DATE)).toBeNull();
  });

  it("throws when the list couldn't be read, so it never passes for an empty one", async () => {
    await expect(withRpc({ event_items_list: refused }).items.eventItems("e1", DATE)).rejects.toBeInstanceOf(ReadError);
  });

  it("counts the sign-ups a delete takes, and throws without a number", async () => {
    const { items, rpcs } = withRpc({ event_item_signup_count: ok(3) });
    expect(await items.itemSignUpCount(ITEM, DATE, true)).toBe(3);
    expect(rpcs).toEqual([["event_item_signup_count", { _item_id: ITEM, _date: DATE, _every_date: true }]]);
    await expect(withRpc().items.itemSignUpCount(ITEM, DATE, false)).rejects.toBeInstanceOf(ReadError);
    await expect(withRpc({ event_item_signup_count: refused }).items.itemSignUpCount(ITEM, DATE, false)).rejects.toBeInstanceOf(ReadError);
  });

  it("reads who a host can assign", async () => {
    const people = [{ id: "p1", first_name: "Ruth", has_login: true }];
    const { items, rpcs } = withRpc({ event_item_assign_choices: ok(people) });
    expect(await items.assignChoices("e1", ITEM, DATE)).toEqual(people);
    expect(rpcs).toEqual([["event_item_assign_choices", { _event_id: "e1", _item_id: ITEM, _date: DATE }]]);
    expect(await withRpc().items.assignChoices("e1", ITEM, DATE)).toEqual([]);
    await expect(withRpc({ event_item_assign_choices: refused }).items.assignChoices("e1", ITEM, DATE)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("writing", () => {
  it("sends each change to its own function", async () => {
    const { items, rpcs } = withRpc();
    const done = { ok: true };
    expect(await items.addEventItem("e1", DATE, { name: "Dessert", needed: 2, everyDate: true })).toEqual(done);
    expect(await items.addEventItem("e1", DATE, { name: "Chips", needed: 1, everyDate: false, forHousehold: true, note: "Salsa too" })).toEqual(done);
    expect(await items.changeEventItem(ITEM, DATE, { name: "Desserts", needed: 3, everyDate: false })).toEqual(done);
    expect(await items.deleteEventItem(ITEM, DATE, true, 0)).toEqual(done);
    expect(await items.signUpForItem(ITEM, DATE, { forHousehold: true, note: "Lasagna" })).toEqual(done);
    expect(await items.setItemNote(SIGN_UP, "")).toEqual(done);
    expect(await items.removeItemSignUp(SIGN_UP)).toEqual(done);
    expect(await items.assignItem(ITEM, DATE, "p1")).toEqual(done);
    expect(await items.setMembersAddItems("e1", true)).toEqual(done);
    expect(rpcs).toEqual([
      ["event_item_add", { _event_id: "e1", _date: DATE, _name: "Dessert", _needed: 2, _every_date: true, _for_household: false, _note: "" }],
      ["event_item_add", { _event_id: "e1", _date: DATE, _name: "Chips", _needed: 1, _every_date: false, _for_household: true, _note: "Salsa too" }],
      ["event_item_change", { _item_id: ITEM, _date: DATE, _name: "Desserts", _needed: 3, _every_date: false }],
      ["event_item_delete", { _item_id: ITEM, _date: DATE, _every_date: true, _seen: 0 }],
      ["event_item_sign_up", { _item_id: ITEM, _date: DATE, _for_household: true, _note: "Lasagna" }],
      ["event_item_note_set", { _signup_id: SIGN_UP, _note: "" }],
      ["event_item_signup_remove", { _signup_id: SIGN_UP }],
      ["event_item_assign", { _item_id: ITEM, _date: DATE, _profile_id: "p1" }],
      ["event_members_add_items_set", { _event_id: "e1", _on: true }],
    ]);
  });

  it.each([
    ["a full item", failing("IT001"), ITEMS_COPY.filled],
    ["a closed date", failing("IT003"), ITEMS_COPY.closed],
    ["a number below the sign-ups", failing("IT002", '{"count": 2, "date": null}'), "2 already signed up. Remove one first."],
    [
      "a number below one date's sign-ups",
      failing("IT002", `{"count": 2, "date": "${DATE}"}`),
      `2 already signed up on ${itemDayLabel(DATE)}. Remove one first.`,
    ],
  ])("shows the line for %s, and logs nothing", async (_what, answer, message) => {
    const { items } = withRpc({ event_item_change: answer });
    expect(await items.changeEventItem(ITEM, DATE, { name: "Dessert", needed: 1, everyDate: true })).toEqual({ ok: false, message });
    expect(logError).not.toHaveBeenCalled();
  });

  it("names a date as the event page does", () => {
    expect(itemDayLabel(DATE)).toBe("Sunday, November 2, 2031");
  });

  it("says the save failed for anything else, and logs ids only", async () => {
    const { items } = withRpc({ event_item_sign_up: refused });
    expect(await items.signUpForItem(ITEM, DATE, { forHousehold: false, note: "Lasagna" })).toEqual({ ok: false, message: ITEMS_COPY.saveFailed });
    expect(logError).toHaveBeenCalledWith("Event items write failed", { code: "42501" }, {
      route: "/g/[groupId]/calendar/[id]",
      step: "event_item_sign_up",
      ids: { item: ITEM },
    });
  });

  it("says the save failed when the request never got an answer", async () => {
    const { client } = recordingClient({});
    (client as unknown as { rpc: unknown }).rpc = () => Promise.reject(new Error("offline"));
    expect(await createSupabaseEventItems(client).removeItemSignUp(SIGN_UP)).toEqual({ ok: false, message: ITEMS_COPY.saveFailed });
  });
});

describe("adding an item", () => {
  it("tells a refusal, by its code, from an answer that never came", async () => {
    const cake = { name: "Cake", needed: 1, everyDate: false };
    const { items } = withRpc({ event_item_add: refused });
    expect(await items.addEventItem(ITEM, DATE, cake)).toEqual({ ok: false, message: ITEMS_COPY.saveFailed, code: "42501" });
    const { client } = recordingClient({});
    (client as unknown as { rpc: unknown }).rpc = () => Promise.reject(new Error("offline"));
    expect(await createSupabaseEventItems(client).addEventItem(ITEM, DATE, cake)).toEqual({ ok: false, message: ITEMS_COPY.saveFailed });
  });
});
