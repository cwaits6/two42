// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoHost, HostPerson } from "@/lib/events/coHosts";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { data?: unknown; error: { code: string } | null };
const insert = vi.fn<(row: unknown) => Answer>();
const remove = vi.fn<(filters: Record<string, string>) => Answer>();
const toastError = vi.fn();
const refresh = vi.fn();
let members: Answer;

let hidden: HiddenPerson[] = [];
vi.mock("@/lib/people/hiddenPeopleClient", () => ({ fetchHiddenPeople: async () => ({ data: hidden, error: null }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { error: (message: string) => toastError(message) } }));
vi.mock("@/lib/analytics/recordUsage", () => ({ recordUsage: async () => {} }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrls: async (urls: (string | null)[]) => urls }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) =>
      table === "group_members"
        ? {
            // One page of members, then the empty page that ends the read.
            select: () => ({
              eq: () => ({
                in: () => ({
                  order: () => ({ range: async (from: number) => (from === 0 ? members : { data: [], error: null }) }),
                }),
              }),
            }),
          }
        : {
            insert: async (row: unknown) => insert(row),
            delete: () => {
              const filters: Record<string, string> = {};
              const chain = {
                eq: (column: string, value: string) => {
                  filters[column] = value;
                  return chain;
                },
                select: async () => remove(filters),
              };
              return chain;
            },
          },
  }),
}));

const { CoHostsSection } = await import("./CoHostsSection");

const person = (i: number): HostPerson => ({
  id: `p${i}`,
  first_name: `Person${i}`,
  last_name: `Last${i}`,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
});
const host = (i: number): CoHost => ({ id: `p${i}`, person: person(i) });
const people = Array.from({ length: 10 }, (_, i) => person(i));

let mounted: { root: Root; container: HTMLElement } | null = null;
const submitted = vi.fn();

function Harness({ initial, canChange }: { initial: CoHost[] | null; canChange: boolean }) {
  const [coHosts, setCoHosts] = useState(initial);
  return createElement(
    "form",
    {
      onSubmit: (e: { preventDefault: () => void }) => {
        e.preventDefault();
        submitted();
      },
    },
    createElement(CoHostsSection, {
      groupId: "g1",
      eventId: "e1",
      makerId: "p0",
      coHosts,
      onChange: (change) => setCoHosts((held) => change(held ?? [])),
      canChange,
    }),
  );
}

async function mount(initial: CoHost[] | null, canChange = true) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  await act(async () => root.render(createElement(Harness, { initial, canChange })));
  return container;
}

const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent!);
const press = (container: HTMLElement, name: string) =>
  act(async () =>
    [...container.querySelectorAll("button")]
      .find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!
      .click(),
  );
const addRows = (container: HTMLElement) => buttons(container).filter((name) => name.startsWith("Add Person"));
const search = (container: HTMLElement, value: string) =>
  act(async () => {
    const input = container.querySelector<HTMLInputElement>("#co-host-search")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  hidden = [];
  members = { data: people.map((profiles) => ({ profiles })), error: null };
  insert.mockReset().mockReturnValue({ error: null });
  remove.mockReset().mockReturnValue({ data: [{ profile_id: "p1" }], error: null });
  toastError.mockReset();
  refresh.mockReset();
  submitted.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

describe("CoHostsSection", () => {
  it("lists seven members who don't host yet, and how many more there are", async () => {
    const container = await mount([host(1)]);
    expect(container.textContent).not.toContain("Search members");
    await press(container, "Add co-host");
    expect(addRows(container)).toEqual([2, 3, 4, 5, 6, 7, 8].map((i) => `Add Person${i} Last${i}`));
    expect(container.textContent).toContain("1 more. Search to find anyone in the group.");
    expect(buttons(container)).not.toContain("Add");
    expect(buttons(container)).not.toContain("Remove");
  });

  it("shows every match of a search and how many were found", async () => {
    const container = await mount([]);
    await press(container, "Add co-host");
    await search(container, "person");
    expect(addRows(container)).toHaveLength(9);
    expect(container.textContent).toContain("9 found");
    expect(container.textContent).not.toContain("more. Search");
    await search(container, "person4");
    expect(addRows(container)).toEqual(["Add Person4 Last4"]);
    expect(container.textContent).toContain("1 found");
    await search(container, "nobody");
    expect(container.textContent).toContain("No one matches your search.");
  });

  it("adds the tapped member at once, without submitting the form, and moves them to the co-hosts", async () => {
    const container = await mount([]);
    await press(container, "Add co-host");
    await press(container, "Add Person3 Last3");
    expect(insert).toHaveBeenCalledExactlyOnceWith({ event_id: "e1", group_id: "g1", profile_id: "p3" });
    expect(buttons(container)).toContain("Remove Person3 Last3");
    expect(addRows(container)).not.toContain("Add Person3 Last3");
    expect(submitted).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Add co-host");
  });

  it("counts someone another host added first as added", async () => {
    insert.mockReturnValue({ error: { code: "23505" } });
    const container = await mount([]);
    await press(container, "Add co-host");
    await press(container, "Add Person3 Last3");
    expect(buttons(container)).toContain("Remove Person3 Last3");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says so and changes nothing when an add is refused", async () => {
    insert.mockReturnValue({ error: { code: "42501" } });
    const container = await mount([]);
    await press(container, "Add co-host");
    await press(container, "Add Person3 Last3");
    expect(toastError).toHaveBeenCalledWith("Couldn't add the co-host. Try again.");
    expect(buttons(container)).not.toContain("Remove Person3 Last3");
  });

  it("removes a co-host with the x, and offers them again", async () => {
    const container = await mount([host(1)]);
    await press(container, "Add co-host");
    await press(container, "Remove Person1 Last1");
    expect(remove).toHaveBeenCalledExactlyOnceWith({ event_id: "e1", profile_id: "p1" });
    expect(buttons(container)).not.toContain("Remove Person1 Last1");
    expect(addRows(container)).toContain("Add Person1 Last1");
  });

  it("treats a remove that matched no row as a failure", async () => {
    remove.mockReturnValue({ data: [], error: null });
    const container = await mount([host(1)]);
    await press(container, "Remove Person1 Last1");
    expect(toastError).toHaveBeenCalledWith("Couldn't remove the co-host. Try again.");
    expect(buttons(container)).toContain("Remove Person1 Last1");
    // It may have landed all the same, so the page reads the co-hosts again.
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("gives a co-host the list and no way to change it", async () => {
    const container = await mount([host(1)], false);
    expect(container.textContent).toContain("Person1 Last1");
    expect(buttons(container)).toEqual([]);
  });

  it("keeps Enter in the search from submitting the form", async () => {
    const container = await mount([]);
    await press(container, "Add co-host");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => container.querySelector("#co-host-search")!.dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);
  });

  it("offers Try again when the members can't be loaded", async () => {
    members = { data: null, error: { code: "57014" } };
    const container = await mount([]);
    await press(container, "Add co-host");
    expect(container.textContent).toContain("Couldn't load members.");
    members = { data: [{ profiles: person(2) }], error: null };
    await press(container, "Try again");
    expect(addRows(container)).toEqual(["Add Person2 Last2"]);
  });

  it("says no one is left to add", async () => {
    members = { data: [{ profiles: person(0) }], error: null };
    const container = await mount([]);
    await press(container, "Add co-host");
    expect(container.textContent).toContain("No other members to add.");
  });

  it("offers a hidden member of this group by name, and nobody from another group", async () => {
    members = { data: [{ profiles: person(2) }], error: null };
    hidden = [hiddenPerson("h1"), hiddenPerson("h2", { first_name: "Otto", group_ids: ["g2"] })];
    const container = await mount([]);
    await press(container, "Add co-host");
    expect(buttons(container)).toContain("Add Hana Hidden");
    expect(container.textContent).not.toContain("Otto");
  });
});
