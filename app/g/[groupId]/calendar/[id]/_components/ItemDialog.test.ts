// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, unmountControls } from "@/components/events/rsvpControlTestHelpers";
import type { EventItem, EventItemList } from "@/lib/events/items";
import {
  alerts,
  button,
  choiceLabel,
  choose,
  chosen,
  click,
  DATE,
  DATE_LABEL,
  dialog,
  fieldValues,
  household,
  item,
  labels,
  list,
  options,
  refused,
  saved,
  stubItemsClient,
  text,
  type,
} from "./itemsTestHelpers";

let stub: ReturnType<typeof stubItemsClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { DeleteItemDialog, deleteOrAsk, ItemDialog } = await import("./ItemDialog");
type Start = Parameters<typeof DeleteItemDialog>[0]["start"];

const onClose = vi.fn();
const onSettled = vi.fn();

const HOST = list({ is_host: true });
const EVERY = item({ is_every_date: true });

const form = (held: EventItemList, changed: EventItem | null = null) =>
  mountControl(createElement(ItemDialog, { list: held, subject: DATE, item: changed, onClose, onSettled }));
const asking = (start: Start, deleted: EventItem = EVERY) =>
  mountControl(createElement(DeleteItemDialog, { item: deleted, date: DATE.date, dateLabel: DATE_LABEL, start, onClose, onSettled }));

beforeEach(() => {
  stub = stubItemsClient();
  onClose.mockClear();
  onSettled.mockClear();
});
afterEach(() => unmountControls());

describe("ItemDialog for a host", () => {
  it("asks for the item or job and the number needed, which starts at 1, and no dates on an event with one", async () => {
    await form(HOST);
    expect(dialog()?.textContent).toContain("Add item");
    expect(fieldValues()).toEqual({ "Item or job": "", "Number needed": "1" });
    expect(options()).toEqual([]);
    expect(labels(dialog())).toEqual(["Cancel", "Save"]);
    expect(button("Save").disabled).toBe(true);
  });

  it("adds the item to the date the page shows", async () => {
    await form(HOST);
    await type("Item or job", "  Dessert ");
    await type("Number needed", "2");
    await click("Save");
    expect(stub.calls).toEqual([
      {
        fn: "event_item_add",
        args: { _event_id: "s1", _date: "2031-11-02", _name: "Dessert", _needed: 2, _every_date: false, _for_household: false, _note: "" },
      },
    ]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("saves no item without a name, or with a number needed outside 1 to 99", async () => {
    await form(HOST);
    await type("Item or job", "Dessert");
    for (const value of ["0", "100", "", "1.5"]) {
      await type("Number needed", value);
      expect([value, button("Save").disabled]).toEqual([value, true]);
    }
    await type("Number needed", "99");
    expect(button("Save").disabled).toBe(false);
    await type("Item or job", "   ");
    expect(button("Save").disabled).toBe(true);
  });

  it("shows both dates options on a repeating event, starting on this date only", async () => {
    await form({ ...HOST, repeats: true });
    expect(choiceLabel()).toBe("Add to");
    expect(options()).toEqual(["This date only", "Every date"]);
    expect(chosen()).toEqual(["This date only"]);
    await type("Item or job", "Coffee");
    await choose("Every date");
    await click("Save");
    expect(stub.calls[0].args).toMatchObject({ _name: "Coffee", _every_date: true });
  });

  it("asks which dates a change to an every-date item is for", async () => {
    await form({ ...HOST, repeats: true }, EVERY);
    expect(dialog()?.textContent).toContain("Edit");
    expect(fieldValues()).toEqual({ "Item or job": "Main dish", "Number needed": "2" });
    expect(choiceLabel()).toBe("Save your changes for this date only, or for every date.");
    expect(options()).toEqual(["This date only", "Every date"]);
    expect(chosen()).toEqual(["This date only"]);
    await type("Item or job", "Mains");
    await click("Save");
    await choose("Every date");
    await click("Save");
    expect(stub.calls).toEqual([
      { fn: "event_item_change", args: { _item_id: "i1", _date: "2031-11-02", _name: "Mains", _needed: 2, _every_date: false } },
      { fn: "event_item_change", args: { _item_id: "i1", _date: "2031-11-02", _name: "Mains", _needed: 2, _every_date: true } },
    ]);
  });

  it("asks about no dates for a this-date-only item, or for a date already changed on its own", async () => {
    await form({ ...HOST, repeats: true }, item());
    expect(options()).toEqual([]);
    await unmountControls();
    await form({ ...HOST, repeats: true }, item({ is_every_date: true, is_own_date: true }));
    expect(options()).toEqual([]);
    await click("Save");
    expect(stub.calls[0].args).toMatchObject({ _every_date: false });
  });

  it("says how many are signed up when the number needed is set below them, and keeps the form", async () => {
    stub.answer("event_item_change", refused("IT002", '{"count": 2, "date": null}'));
    stub.answer("event_item_change", refused("IT002", '{"count": 2, "date": "2031-11-09"}'));
    await form({ ...HOST, repeats: true }, EVERY);
    await type("Number needed", "1");
    await click("Save");
    expect(alerts()).toEqual(["2 already signed up. Remove one first."]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(false);
    await choose("Every date");
    await click("Save");
    expect(alerts()).toEqual(["2 already signed up on Sunday, November 9, 2031. Remove one first."]);
    expect(dialog()).not.toBeNull();
  });

  it("closes without saving", async () => {
    await form(HOST);
    await click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    expect(stub.calls).toEqual([]);
  });
});

describe("ItemDialog for a member", () => {
  const MEMBER = list({ members_add_items: true, repeats: true });

  it("asks for the name, who is signing up and a note, and for no number and no dates", async () => {
    await form({ ...MEMBER, my_household: household({ is_shared_name: true }) });
    expect(fieldValues()).toEqual({ "Item or job": "", "Note (optional)": "" });
    expect(text()).toContain("Such as what you're bringing.");
    expect(choiceLabel()).toBe("Who is signing up?");
    expect(options()).toEqual(["Smith Family (Robert and Margaret)", "Just me"]);
    expect(chosen()).toEqual(["Smith Family (Robert and Margaret)"]);
  });

  it("adds their item with their household on it, or only them", async () => {
    await form({ ...MEMBER, my_household: household() });
    await type("Item or job", "Chips");
    await type("Note (optional)", " Salsa too ");
    await click("Save");
    await choose("Just me");
    await click("Save");
    const added = { _event_id: "s1", _date: "2031-11-02", _name: "Chips", _needed: 1, _every_date: false, _note: "Salsa too" };
    expect(stub.calls).toEqual([
      { fn: "event_item_add", args: { ...added, _for_household: true } },
      { fn: "event_item_add", args: { ...added, _for_household: false } },
    ]);
  });

  it("gives a member with no household no choice", async () => {
    await form(MEMBER);
    expect(options()).toEqual([]);
    await type("Item or job", "Chips");
    await click("Save");
    expect(stub.calls[0].args).toMatchObject({ _for_household: false, _note: "" });
  });

  it("lets them change only the name of an item they added", async () => {
    await form({ ...MEMBER, my_household: household() }, item({ name: "Chips", needed: 1, is_member_added: true, can_edit: true }));
    expect(fieldValues()).toEqual({ "Item or job": "Chips" });
    expect(options()).toEqual([]);
    await type("Item or job", "Chips and dip");
    await click("Save");
    expect(stub.calls).toEqual([
      { fn: "event_item_change", args: { _item_id: "i1", _date: "2031-11-02", _name: "Chips and dip", _needed: 1, _every_date: false } },
    ]);
  });
});

describe("DeleteItemDialog", () => {
  it("asks which dates an every-date item is deleted from, naming the date shown", async () => {
    await asking({ ask: "which" });
    expect(dialog()?.textContent).toContain("Delete which dates?");
    expect(text()).toContain("This event repeats. Delete this item from only the Sunday, November 2, 2031 date, or from every date?");
    expect(labels(dialog()).sort()).toEqual(["All dates", "Cancel", "This date only"]);
    expect(stub.calls).toEqual([]);
  });

  it("deletes from this date straight away when nobody is signed up there", async () => {
    stub.answer("event_item_signup_count", saved(0));
    await asking({ ask: "which" });
    await click("This date only");
    expect(stub.calls).toEqual([
      { fn: "event_item_signup_count", args: { _item_id: "i1", _date: "2031-11-02", _every_date: false } },
      { fn: "event_item_delete", args: { _item_id: "i1", _date: "2031-11-02", _every_date: false, _seen: 0 } },
    ]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("asks before every date loses its sign-ups, then deletes from every date", async () => {
    stub.answer("event_item_signup_count", saved(3));
    await asking({ ask: "which" });
    await click("All dates");
    expect(dialog()?.textContent).toContain("Delete this item?");
    expect(text()).toContain("It has 3 sign-ups on dates still to come. Nobody will be told.");
    expect(labels(dialog())).toEqual(["Cancel", "Delete item"]);
    expect(onSettled).not.toHaveBeenCalled();
    stub.answer("event_item_signup_count", saved(3));
    await click("Delete item");
    expect(stub.calls).toEqual([
      { fn: "event_item_signup_count", args: { _item_id: "i1", _date: "2031-11-02", _every_date: true } },
      { fn: "event_item_signup_count", args: { _item_id: "i1", _date: "2031-11-02", _every_date: true } },
      { fn: "event_item_delete", args: { _item_id: "i1", _date: "2031-11-02", _every_date: true, _seen: 3 } },
    ]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("asks before one date loses its one sign-up", async () => {
    await asking({ ask: "confirm", count: 1, everyDate: false }, item());
    expect(text()).toContain("It has 1 sign-up. Nobody will be told.");
    stub.answer("event_item_signup_count", saved(1));
    await click("Delete item");
    expect(stub.calls.at(-1)).toEqual({ fn: "event_item_delete", args: { _item_id: "i1", _date: "2031-11-02", _every_date: false, _seen: 1 } });
  });

  it("asks again, deleting nothing, when someone signed up after the question", async () => {
    await asking({ ask: "confirm", count: 1, everyDate: false }, item());
    stub.answer("event_item_signup_count", saved(2));
    await click("Delete item");
    expect(text()).toContain("It has 2 sign-ups. Nobody will be told.");
    expect(stub.calls.map((c) => c.fn)).toEqual(["event_item_signup_count"]);
  });

  it("says so and stays open when the delete is refused or the count can't be read", async () => {
    stub.answer("event_item_signup_count", refused("57014"));
    await asking({ ask: "which" });
    await click("All dates");
    expect(alerts()).toEqual(["Couldn't save. Try again."]);
    expect(dialog()?.textContent).toContain("Delete which dates?");
    stub.answer("event_item_signup_count", saved(0));
    stub.answer("event_item_delete", refused("IT003"));
    await click("This date only");
    expect(alerts()).toEqual(["This list can't change now."]);
    expect(onSettled.mock.calls).toEqual([[false], [false]]);
  });

  it("deletes nothing on Cancel", async () => {
    await asking({ ask: "confirm", count: 2, everyDate: false }, item());
    await click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    expect(stub.calls).toEqual([]);
  });
});

describe("deleteOrAsk", () => {
  it("deletes an item with no sign-ups, and hands back the question for one that has them", async () => {
    stub.answer("event_item_signup_count", saved(0));
    expect(await deleteOrAsk(item(), DATE.date, false)).toEqual({ failure: null });
    expect(stub.calls.map((c) => c.fn)).toEqual(["event_item_signup_count", "event_item_delete"]);
    stub.answer("event_item_signup_count", saved(2));
    expect(await deleteOrAsk(item(), DATE.date, false)).toEqual({ ask: "confirm", count: 2, everyDate: false });
    expect(stub.calls).toHaveLength(3);
  });

  it("deletes nothing when the sign-ups can't be counted", async () => {
    stub.answer("event_item_signup_count", refused("42501"));
    expect(await deleteOrAsk(item(), DATE.date, false)).toEqual({ failure: "Couldn't save. Try again." });
    expect(stub.calls.map((c) => c.fn)).toEqual(["event_item_signup_count"]);
  });
});
