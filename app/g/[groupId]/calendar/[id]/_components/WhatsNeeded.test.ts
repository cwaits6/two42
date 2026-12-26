// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, unmountControls } from "@/components/events/rsvpControlTestHelpers";
import type { EventItemList } from "@/lib/events/items";
import {
  alerts,
  chosen,
  click,
  DATE,
  DATE_LABEL,
  dialog,
  fieldValues,
  household,
  householdSignUp,
  item,
  labels,
  list,
  named,
  options,
  refused,
  saved,
  signUp,
  stubItemsClient,
  text,
} from "./itemsTestHelpers";

let stub: ReturnType<typeof stubItemsClient>;
const refresh = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { WhatsNeeded } = await import("./WhatsNeeded");

const element = (held: EventItemList | "failed") => createElement(WhatsNeeded, { list: held, ...DATE, dateLabel: DATE_LABEL });
const show = (held: EventItemList | "failed") => mountControl(element(held));

const section = () => document.querySelector("section");
const heading = () => document.querySelector("h2")?.textContent;
/** Each item's line: its name and how much of it is taken. */
const items = () => Array.from(document.querySelectorAll("section > ul > li")).map((li) => `${li.querySelector("h3")?.textContent}: ${li.querySelector("h3 + p")?.textContent}`);
/** Who is on an item, each with their note. */
const signedUp = (name: string) =>
  Array.from(named(name).querySelectorAll("li")).map((li) => Array.from(li.querySelectorAll("p")).map((p) => p.textContent));
const toggle = () => document.querySelector<HTMLElement>('[role="switch"]');

const MAIN = item({ taken: 1 });
const DESSERT = item({ id: "i2", name: "Dessert", needed: 1, taken: 1 });
const RUTH = signUp({ note: "Lasagna" });
const SMITHS = householdSignUp({ item_id: "i2" });

beforeEach(() => {
  stub = stubItemsClient();
  refresh.mockClear();
});
afterEach(() => unmountControls());

describe("WhatsNeeded", () => {
  it("shows each item with how many are taken, who has it and their note, and how many are still open", async () => {
    await show(list({ items: [MAIN, DESSERT], signups: [RUTH, SMITHS] }));
    expect(heading()).toBe("What's needed");
    expect(section()?.getAttribute("aria-labelledby")).toBe(document.querySelector("h2")?.id);
    expect(text()).toContain("1 still open");
    expect(items()).toEqual(["Main dish: 1 of 2", "Dessert: Full"]);
    expect(signedUp("Main dish")).toEqual([["Ruth Park", "Lasagna"]]);
    expect(signedUp("Dessert")).toEqual([["Smith Family"]]);
  });

  it("says when everything is covered", async () => {
    await show(list({ items: [DESSERT], signups: [SMITHS] }));
    expect(text()).toContain("Everything is covered.");
    expect(text()).not.toContain("still open");
  });

  it("shows only counts to someone the names are kept from, and their own household's sign-up", async () => {
    const ours = householdSignUp({ is_ours: true, note: "Rolls" });
    await show(list({ sees_names: false, my_household: household(), items: [item({ needed: 3, taken: 2 })], signups: [ours] }));
    expect(items()).toEqual(["Main dish: 2 of 3"]);
    expect(signedUp("Main dish")).toEqual([["Smith Family", "Rolls"]]);
    expect(labels(named("Smith Family"))).toEqual(["Edit note", "Take us off"]);
  });

  it("offers a member Sign up on an open item, and nothing on a full one", async () => {
    await show(list({ items: [MAIN, DESSERT], signups: [RUTH, SMITHS] }));
    expect(labels(named("Main dish"))).toEqual(["Sign up"]);
    expect(labels(named("Dessert"))).toEqual([]);
    expect(toggle()).toBeNull();
    expect(labels()).not.toContain("Add item");
  });

  it("opens the sign-up form on the household, and reads the page again once it is saved", async () => {
    await show(list({ my_household: household(), items: [MAIN], signups: [RUTH] }));
    await click("Sign up");
    expect(dialog()?.textContent).toContain("Who is signing up?");
    expect(chosen()).toEqual(["Smith Family"]);
    await click("Sign up", dialog());
    expect(stub.calls).toEqual([
      { fn: "event_item_sign_up", args: { _item_id: "i1", _date: "2031-11-02", _for_household: true, _note: "" } },
    ]);
    expect(dialog()).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the form open and reads the page again when the item just filled up", async () => {
    stub.answer("event_item_sign_up", refused("IT001"));
    await show(list());
    await click("Sign up");
    await click("Sign up", dialog());
    expect(alerts()).toEqual(["That one just filled up."]);
    expect(dialog()).not.toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("lets a member change the note of their own sign-up or take their name off, and offers them no second Sign up", async () => {
    const mine = signUp({ is_mine: true, note: "Lasagna" });
    await show(list({ items: [MAIN], signups: [mine] }));
    expect(labels(named("Main dish"))).toEqual(["Edit note", "Take my name off"]);
    await click("Edit note");
    expect(fieldValues()).toEqual({ "Note (optional)": "Lasagna" });
    await click("Cancel");
    expect(dialog()).toBeNull();
    await click("Take my name off");
    expect(stub.calls).toEqual([{ fn: "event_item_signup_remove", args: { _signup_id: "u1" } }]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("lets anyone of the household take it off, and still sign up as themself", async () => {
    await show(list({ my_household: household(), items: [MAIN], signups: [householdSignUp({ item_id: "i1", is_ours: true })] }));
    expect(labels(named("Main dish"))).toEqual(["Edit note", "Take us off", "Sign up"]);
    await click("Sign up");
    expect(options()).toEqual([]);
    await click("Cancel");
    await click("Take us off");
    expect(stub.calls).toEqual([{ fn: "event_item_signup_remove", args: { _signup_id: "u2" } }]);
  });

  it("gives a member no button on another person's sign-up", async () => {
    await show(list({ items: [MAIN], signups: [RUTH] }));
    expect(labels(named("Ruth Park"))).toEqual([]);
  });

  it("says why a change was refused", async () => {
    stub.answer("event_item_signup_remove", refused("IT003"));
    await show(list({ items: [MAIN], signups: [signUp({ is_mine: true })] }));
    await click("Take my name off");
    expect(alerts()).toEqual(["This list can't change now."]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  describe("for a host", () => {
    const HOSTED = list({
      is_host: true,
      items: [{ ...MAIN, can_edit: true }, { ...DESSERT, can_edit: true }],
      signups: [RUTH, SMITHS],
    });

    it("offers every tool, with Assign someone only on an open item and Remove on each sign-up", async () => {
      await show(HOSTED);
      expect(labels(named("Main dish"))).toEqual(["Remove", "Sign up", "Assign someone", "Edit", "Delete item"]);
      expect(labels(named("Dessert"))).toEqual(["Remove", "Edit", "Delete item"]);
      expect(labels()).toContain("Add item");
    });

    it("removes a sign-up without asking, a household's too", async () => {
      await show(HOSTED);
      await click("Remove", named("Smith Family"));
      expect(stub.calls).toEqual([{ fn: "event_item_signup_remove", args: { _signup_id: "u2" } }]);
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("can't change the note of someone else's sign-up, and takes their own name off as a member does", async () => {
      await show({ ...HOSTED, signups: [RUTH, signUp({ id: "u5", first_name: "Leah", is_mine: true })] });
      expect(labels(named("Ruth Park"))).toEqual(["Remove"]);
      expect(labels(named("Leah Park"))).toEqual(["Edit note", "Take my name off"]);
    });

    it("opens the item form to add and to change, and the member list to assign", async () => {
      await show(HOSTED);
      await click("Add item");
      expect(fieldValues()).toEqual({ "Item or job": "", "Number needed": "1" });
      await click("Cancel");
      await click("Edit", named("Dessert"));
      expect(fieldValues()).toEqual({ "Item or job": "Dessert", "Number needed": "1" });
      await click("Cancel");
      stub.answer("event_item_assign_choices", saved([]));
      await click("Assign someone");
      expect(dialog()?.textContent).toContain("Search members");
      expect(stub.calls).toEqual([
        { fn: "event_item_assign_choices", args: { _event_id: "s1", _item_id: "i1", _date: "2031-11-02" } },
      ]);
    });

    it("deletes a this-date-only item nobody is signed up on straight away", async () => {
      stub.answer("event_item_signup_count", saved(0));
      await show(HOSTED);
      await click("Delete item", named("Main dish"));
      expect(stub.calls).toEqual([
        { fn: "event_item_signup_count", args: { _item_id: "i1", _date: "2031-11-02", _every_date: false } },
        { fn: "event_item_delete", args: { _item_id: "i1", _date: "2031-11-02", _every_date: false, _seen: 0 } },
      ]);
      expect(dialog()).toBeNull();
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("asks first when the item has sign-ups", async () => {
      stub.answer("event_item_signup_count", saved(1));
      await show(HOSTED);
      await click("Delete item", named("Dessert"));
      expect(dialog()?.textContent).toContain("Delete this item?");
      expect(dialog()?.textContent).toContain("It has 1 sign-up. Nobody will be told.");
      expect(stub.calls.map((c) => c.fn)).toEqual(["event_item_signup_count"]);
      stub.answer("event_item_signup_count", saved(1));
      await click("Delete item", dialog());
      expect(stub.calls.at(-1)).toEqual({ fn: "event_item_delete", args: { _item_id: "i2", _date: "2031-11-02", _every_date: false, _seen: 1 } });
      expect(dialog()).toBeNull();
    });

    it("asks which dates before an every-date item is deleted, naming the date shown", async () => {
      await show({ ...HOSTED, repeats: true, items: [{ ...MAIN, can_edit: true, is_every_date: true }] });
      await click("Delete item");
      expect(dialog()?.textContent).toContain("Delete which dates?");
      expect(dialog()?.textContent).toContain(`only the ${DATE_LABEL} date`);
      expect(stub.calls).toEqual([]);
    });

    it("says so when a delete with no question fails", async () => {
      stub.answer("event_item_signup_count", refused("57014"));
      await show(HOSTED);
      await click("Delete item", named("Main dish"));
      expect(alerts()).toEqual(["Couldn't save. Try again."]);
      expect(stub.calls.map((c) => c.fn)).toEqual(["event_item_signup_count"]);
    });

    it("has the switch that lets members add their own items, with what it does", async () => {
      await show(HOSTED);
      const control = toggle()!;
      expect(document.getElementById(control.getAttribute("aria-labelledby")!)?.textContent).toBe("Let members add their own items");
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(
        "Anyone in the group can add what they're bringing.",
      );
      expect(control.getAttribute("aria-checked")).toBe("false");
      await act(async () => control.click());
      expect(control.getAttribute("aria-checked")).toBe("true");
      expect(stub.calls).toEqual([{ fn: "event_members_add_items_set", args: { _event_id: "s1", _on: true } }]);
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("puts the switch back and says so when it couldn't be saved", async () => {
      stub.answer("event_members_add_items_set", refused("42501"));
      await show({ ...HOSTED, members_add_items: true });
      await act(async () => toggle()!.click());
      expect(toggle()!.getAttribute("aria-checked")).toBe("true");
      expect(alerts()).toEqual(["Couldn't save. Try again."]);
    });

    it("shows the setting a later read of the page brings", async () => {
      const view = await show(HOSTED);
      await act(async () => toggle()!.click());
      await view.rerender(element({ ...HOSTED, members_add_items: true }));
      expect(toggle()!.getAttribute("aria-checked")).toBe("true");
      await view.rerender(element(HOSTED));
      expect(toggle()!.getAttribute("aria-checked")).toBe("false");
    });

    it("shows a later read that brings the setting back to what it was", async () => {
      const view = await show(HOSTED);
      await act(async () => toggle()!.click());
      await view.rerender(element({ ...HOSTED }));
      expect(toggle()!.getAttribute("aria-checked")).toBe("false");
    });

    it("takes no second tap while the switch is saving", async () => {
      let finish = () => {};
      stub.client.rpc = async (fn, args) => {
        stub.calls.push({ fn, args });
        await new Promise<void>((resolve) => (finish = resolve));
        return saved();
      };
      await show(HOSTED);
      await act(async () => toggle()!.click());
      await act(async () => toggle()!.click());
      expect(stub.calls).toHaveLength(1);
      expect(toggle()!.getAttribute("aria-checked")).toBe("true");
      await act(async () => finish());
    });

    it("says what an empty list is for", async () => {
      await show({ ...HOSTED, items: [], signups: [] });
      expect(text()).toContain("Nothing on the list yet. Add what people should bring or do.");
      expect(text()).not.toContain("still open");
      expect(labels()).toEqual(["Add item"]);
    });
  });

  describe("when members can add their own items", () => {
    const OPEN = list({ members_add_items: true, my_household: household() });

    it("offers a member Add item, with their household to sign up, and no switch", async () => {
      await show(OPEN);
      expect(toggle()).toBeNull();
      await click("Add item");
      expect(fieldValues()).toEqual({ "Item or job": "", "Note (optional)": "" });
      expect(chosen()).toEqual(["Smith Family"]);
    });

    it("lets the member who added an item change its name or delete it, and assign nobody", async () => {
      const chips = item({ id: "i3", name: "Chips", needed: 1, taken: 1, is_member_added: true, can_edit: true });
      await show({ ...OPEN, items: [MAIN, chips], signups: [signUp({ id: "u3", item_id: "i3", is_mine: true })] });
      expect(labels(named("Chips"))).toEqual(["Edit note", "Take my name off", "Edit", "Delete item"]);
      expect(labels(named("Main dish"))).toEqual(["Sign up"]);
      await click("Edit");
      expect(fieldValues()).toEqual({ "Item or job": "Chips" });
    });

    it("tells a member what an empty list is for", async () => {
      await show({ ...OPEN, items: [] });
      expect(text()).toContain("Nothing on the list yet. Add what you're bringing.");
    });
  });

  it("shows a member nothing for a list with no items that they can't add to", async () => {
    await show(list({ items: [] }));
    expect(section()).toBeNull();
    expect(text()).toBe("");
  });

  it("can only be read once the date has ended or is cancelled, by a host too", async () => {
    await show(list({ can_change: false, is_host: true, members_add_items: true, items: [MAIN, DESSERT], signups: [signUp({ is_mine: true }), SMITHS] }));
    expect(items()).toEqual(["Main dish: 1 of 2", "Dessert: Full"]);
    expect(signedUp("Dessert")).toEqual([["Smith Family"]]);
    expect(labels()).toEqual([]);
    expect(toggle()).toBeNull();
  });

  it("says the list couldn't be loaded", async () => {
    await show("failed");
    expect(heading()).toBe("What's needed");
    expect(text()).toContain("Couldn't load the list.");
    expect(labels()).toEqual([]);
  });
});
