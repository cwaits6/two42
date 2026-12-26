// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, unmountControls } from "@/components/events/rsvpControlTestHelpers";
import {
  alerts,
  button,
  click,
  DATE,
  dialog,
  fieldValues,
  item,
  labels,
  refused,
  saved,
  stubItemsClient,
  text,
  type,
} from "./itemsTestHelpers";

let stub: ReturnType<typeof stubItemsClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { AssignDialog } = await import("./AssignDialog");

const onClose = vi.fn();
const onSettled = vi.fn();

const person = (id: string, first: string, last: string, has_login = true) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  has_login,
});
const PEOPLE = [person("p3", "Ruth", "Park"), person("p1", "Anne", "Abara"), person("p2", "Isaac", "Lund", false)];

const open = () =>
  mountControl(createElement(AssignDialog, { subject: DATE, item: item({ name: "Cleanup" }), onClose, onSettled }));

beforeEach(() => {
  stub = stubItemsClient();
  stub.answer("event_item_assign_choices", saved(PEOPLE));
  onClose.mockClear();
  onSettled.mockClear();
});
afterEach(() => unmountControls());

describe("AssignDialog", () => {
  it("lists who can be put on the item, in name order, under a search field", async () => {
    await open();
    expect(stub.calls).toEqual([
      { fn: "event_item_assign_choices", args: { _event_id: "s1", _item_id: "i1", _date: "2031-11-02" } },
    ]);
    expect(dialog()?.textContent).toContain("Assign someone");
    expect(dialog()?.textContent).toContain("Cleanup");
    expect(fieldValues()).toEqual({ "Search members": "" });
    expect(labels(dialog())).toEqual(["Anne Abara", "Isaac Lund", "Ruth Park"]);
  });

  it("says beside a member with no account that they can't be told, and beside nobody else", async () => {
    await open();
    const note = document.getElementById(button("Isaac Lund").getAttribute("aria-describedby")!);
    expect(note?.textContent).toBe("No account, so we can't tell them.");
    expect(button("Anne Abara").hasAttribute("aria-describedby")).toBe(false);
    expect(text().split("No account, so we can't tell them.")).toHaveLength(2);
  });

  it("narrows the list as a name is typed, and says when nobody is found", async () => {
    await open();
    await type("Search members", "par");
    expect(labels(dialog())).toEqual(["Ruth Park"]);
    expect(text()).not.toContain("No members found.");
    await type("Search members", "zzz");
    expect(labels(dialog())).toEqual([]);
    expect(text()).toContain("No members found.");
  });

  it("says nobody is found when the group has nobody left to assign", async () => {
    stub = stubItemsClient();
    stub.answer("event_item_assign_choices", saved([]));
    await open();
    expect(text()).toContain("No members found.");
  });

  it("puts the person chosen on the item", async () => {
    await open();
    await click("Isaac Lund");
    expect(stub.calls[1]).toEqual({ fn: "event_item_assign", args: { _item_id: "i1", _date: "2031-11-02", _profile_id: "p2" } });
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("says the item filled up, and keeps the list", async () => {
    stub.answer("event_item_assign", refused("IT001"));
    await open();
    await click("Ruth Park");
    expect(alerts()).toEqual(["That one just filled up."]);
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(false);
    expect(labels(dialog())).toHaveLength(3);
  });

  it("says the members couldn't be loaded rather than that there are none", async () => {
    stub = stubItemsClient();
    stub.answer("event_item_assign_choices", refused("57014"));
    await open();
    expect(alerts()).toEqual(["Couldn't load the list."]);
    expect(text()).not.toContain("No members found.");
  });
});
