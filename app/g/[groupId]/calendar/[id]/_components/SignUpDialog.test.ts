// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, unmountControls } from "@/components/events/rsvpControlTestHelpers";
import type { EventItemList, ItemSignUp } from "@/lib/events/items";
import {
  alerts,
  choiceLabel,
  choose,
  chosen,
  click,
  DATE,
  dialog,
  field,
  fieldValues,
  household,
  householdSignUp,
  item,
  labels,
  list,
  options,
  refused,
  signUp,
  stubItemsClient,
  text,
  type,
} from "./itemsTestHelpers";

let stub: ReturnType<typeof stubItemsClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { SignUpDialog } = await import("./SignUpDialog");

const onClose = vi.fn();
const onSettled = vi.fn();

const open = (held: EventItemList, changed: ItemSignUp | null = null) =>
  mountControl(
    createElement(SignUpDialog, { list: held, item: held.items[0], date: DATE.date, signUp: changed, onClose, onSettled }),
  );

beforeEach(() => {
  stub = stubItemsClient();
  onClose.mockClear();
  onSettled.mockClear();
});
afterEach(() => unmountControls());

describe("SignUpDialog", () => {
  it("names the item and asks a member with no household only for a note", async () => {
    await open(list());
    expect(dialog()?.textContent).toContain("Main dish");
    expect(options()).toEqual([]);
    expect(fieldValues()).toEqual({ "Note (optional)": "" });
    expect(text()).toContain("Such as what you're bringing.");
    expect(field("Note (optional)").maxLength).toBe(60);
    expect(labels(dialog())).toEqual(["Cancel", "Sign up"]);
    await click("Sign up");
    expect(stub.calls).toEqual([
      { fn: "event_item_sign_up", args: { _item_id: "i1", _date: "2031-11-02", _for_household: false, _note: "" } },
    ]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("starts a member in a household on the household, under its name as stored", async () => {
    await open(list({ my_household: household() }));
    expect(choiceLabel()).toBe("Who is signing up?");
    expect(options()).toEqual(["Smith Family", "Just me"]);
    expect(chosen()).toEqual(["Smith Family"]);
    await type("Note (optional)", " Lasagna ");
    await click("Sign up");
    expect(stub.calls[0].args).toEqual({ _item_id: "i1", _date: "2031-11-02", _for_household: true, _note: "Lasagna" });
  });

  it("signs up only the member on Just me", async () => {
    await open(list({ my_household: household() }));
    await choose("Just me");
    await click("Sign up");
    expect(stub.calls[0].args).toMatchObject({ _for_household: false });
  });

  it("adds the adults' first names to a household name another household shares, as the list does", async () => {
    await open(list({ my_household: household({ is_shared_name: true }) }));
    expect(options()).toEqual(["Smith Family (Robert and Margaret)", "Just me"]);
  });

  it("asks no one whose household is already on the item who is signing up", async () => {
    await open(list({ my_household: household(), signups: [householdSignUp({ is_ours: true })], items: [item({ taken: 1 })] }));
    expect(options()).toEqual([]);
    await click("Sign up");
    expect(stub.calls[0].args).toMatchObject({ _for_household: false });
  });

  it("says the item filled up, and keeps the form", async () => {
    stub.answer("event_item_sign_up", refused("IT001"));
    await open(list());
    await click("Sign up");
    expect(alerts()).toEqual(["That one just filled up."]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(false);
    expect(dialog()).not.toBeNull();
  });

  it("changes the note of a sign-up, starting from the one it has, and can clear it", async () => {
    const mine = signUp({ is_mine: true, note: "Lasagna" });
    await open(list({ my_household: household(), signups: [mine], items: [item({ taken: 1 })] }), mine);
    expect(dialog()?.textContent).toContain("Edit note");
    expect(options()).toEqual([]);
    expect(fieldValues()).toEqual({ "Note (optional)": "Lasagna" });
    expect(labels(dialog())).toEqual(["Cancel", "Save"]);
    await type("Note (optional)", "");
    await click("Save");
    expect(stub.calls).toEqual([{ fn: "event_item_note_set", args: { _signup_id: "u1", _note: "" } }]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("closes without saving", async () => {
    await open(list());
    await click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    expect(stub.calls).toEqual([]);
  });
});
