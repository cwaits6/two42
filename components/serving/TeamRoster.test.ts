// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { TeamRosterPerson } from "./TeamRoster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WriteResult = { data: { profile_id: string }[] | null; error: { message: string } | null; status: number };
let result: WriteResult;

// Both writes end in .select(), which is where the result resolves.
vi.mock("@/lib/supabase/client", () => {
  const chain = {
    insert: () => chain,
    delete: () => chain,
    eq: () => chain,
    select: async () => result,
  };
  return { createClient: () => ({ from: () => chain }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { TeamRoster, spouseAmong } = await import("./TeamRoster");

const henry: TeamRosterPerson = {
  id: "p-henry",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  avatar_url: null,
  family_id: null,
  relationship: null,
};
const zoe = { ...henry, id: "p-zoe", first_name: "Zoe", last_name: "Dummyfield" };
const nameless = { ...henry, id: "p-new", first_name: null, last_name: null };

let root: Root;

beforeEach(() => {
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(
  candidates: TeamRosterPerson[] = [zoe],
  isPrayerTeam = false,
  hiddenCount = 0,
  coupleHouseholds: string[] = [],
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(TeamRoster, {
        teamId: "t1",
        teamName: "Greeters",
        groupName: "Group B",
        members: [{ ...henry, is_leader: false }],
        candidates,
        coupleHouseholds,
        isPrayerTeam,
        hiddenCount,
      }),
    ),
  );
}

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
  );
  if (!button) throw new Error(`No button "${label}"`);
  await act(async () => button.click());
}

const dialog = () => document.querySelector('[role="dialog"]');

describe("TeamRoster writes that touch no row", () => {
  it("reports a remove that deletes nothing as a failure and keeps the dialog open", async () => {
    result = { data: [], error: null, status: 200 };
    await mount();
    await click("Remove Henry Mockingham from Greeters");
    await click("Remove from team");

    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
  });

  it("reports an add that inserts nothing as a failure", async () => {
    result = { data: [], error: null, status: 201 };
    await mount();
    await click("Add person");
    await click("Add Zoe Dummyfield to Greeters");

    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reports a remove that deletes the row as done", async () => {
    result = { data: [{ profile_id: henry.id }], error: null, status: 200 };
    await mount();
    await click("Remove Henry Mockingham from Greeters");
    await click("Remove from team");

    expect(toast.success).toHaveBeenCalledWith("Removed Henry Mockingham from Greeters.");
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("TeamRoster add-people search", () => {
  async function search(text: string) {
    const input = document.querySelector("input") as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const addButtons = () =>
    [...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")).filter((l) => l?.startsWith("Add "));

  it("finds someone with no name on file by what they are shown as", async () => {
    await mount([zoe, nameless]);
    await click("Add person");
    await search("no name");

    expect(addButtons()).toEqual(["Add No name on file to Greeters"]);
  });

  it("asks about a spouse who is in the group but not on the team, and adds both", async () => {
    result = { data: [{ profile_id: "x" }], error: null, status: 201 };
    const marcus = { ...henry, id: "p-marcus", first_name: "Marcus", last_name: "Bell", family_id: "f-bell", relationship: "primary" };
    const dana = { ...henry, id: "p-dana", first_name: "Dana", last_name: "Bell", family_id: "f-bell", relationship: "spouse" };
    const kid = { ...henry, id: "p-kid", first_name: "Sam", last_name: "Bell", family_id: "f-bell", relationship: "child" };
    await mount([zoe, marcus, dana, kid], false, 0, ["f-bell"]);
    await click("Add person");
    await click("Add Marcus Bell to Greeters");
    expect(document.body.textContent).toContain("Also add Dana Bell?");
    await click("Add both");
    expect(toast.success).toHaveBeenCalledWith("Added Marcus Bell and Dana Bell to Greeters.");

    await click("Add Sam Bell to Greeters");
    expect(document.body.textContent).not.toContain("Also add");
    expect(toast.success).toHaveBeenLastCalledWith("Added Sam Bell to Greeters.");
  });

  it("adds just the one person when asked to", async () => {
    result = { data: [{ profile_id: "x" }], error: null, status: 201 };
    const marcus = { ...henry, id: "p-marcus", first_name: "Marcus", last_name: "Bell", family_id: "f-bell", relationship: "primary" };
    const dana = { ...henry, id: "p-dana", first_name: "Dana", last_name: "Bell", family_id: "f-bell", relationship: "spouse" };
    await mount([marcus, dana], false, 0, ["f-bell"]);
    await click("Add person");
    await click("Add Marcus Bell to Greeters");
    await click("Just Marcus");
    expect(toast.success).toHaveBeenCalledWith("Added Marcus Bell to Greeters.");
  });

  it("asks nothing in a household that isn't known to have exactly two, and adds only that person", async () => {
    result = { data: [{ profile_id: "x" }], error: null, status: 201 };
    const marcus = { ...henry, id: "p-marcus", first_name: "Marcus", last_name: "Bell", family_id: "f-bell", relationship: "primary" };
    const dana = { ...henry, id: "p-dana", first_name: "Dana", last_name: "Bell", family_id: "f-bell", relationship: "spouse" };
    await mount([marcus, dana], false, 0, ["f-other"]);
    await click("Add person");
    await click("Add Marcus Bell to Greeters");
    expect(document.body.textContent).not.toContain("Also add");
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Added Marcus Bell to Greeters.");
  });

  it("still finds people by name", async () => {
    await mount([zoe, nameless]);
    await click("Add person");
    await search("dummy");

    expect(addButtons()).toEqual(["Add Zoe Dummyfield to Greeters"]);
  });
});

describe("spouseAmong", () => {
  const inHousehold = (id: string, relationship: string) => ({ ...henry, id, family_id: "f-bell", relationship });
  const primary = inHousehold("p-primary", "primary");
  const spouse = inHousehold("p-spouse", "spouse");
  const child = inHousehold("p-child", "child");

  it("names the spouse, never the adult child listed first", () => {
    expect(spouseAmong(primary, [child, primary, spouse], ["f-bell"])).toBe(spouse);
    expect(spouseAmong(spouse, [child, primary, spouse], ["f-bell"])).toBe(primary);
  });

  it.each(["child", "parent", "sibling", "other"])("names nobody for a person stored as %s", (relationship) => {
    expect(spouseAmong(inHousehold("p-x", relationship), [primary, spouse], ["f-bell"])).toBeNull();
  });

  it("names nobody in a household with more than two, even when only two can be added", () => {
    expect(spouseAmong(primary, [primary, spouse], [])).toBeNull();
  });

  it("names nobody when the spouse can't be added", () => {
    expect(spouseAmong(primary, [primary, child], ["f-bell"])).toBeNull();
  });

  it("names an adult child still stored as Primary in a household of exactly two", () => {
    const stillPrimary = inHousehold("p-grown", "primary");
    expect(spouseAmong(primary, [primary, stillPrimary], ["f-bell"])).toBe(stillPrimary);
  });
});

describe("TeamRoster on the prayer team", () => {
  const note = "People on this team read requests shared with the prayer team.";

  it("tells whoever changes the roster that its people read prayer-team requests", async () => {
    await mount([zoe], true);
    expect(document.body.textContent).toContain(note);
  });

  it("says nothing of it on another team", async () => {
    await mount();
    expect(document.body.textContent).not.toContain(note);
  });

  it("counts the people on it who aren't listed, beside the names it shows", async () => {
    await mount([zoe], true, 1);
    expect(document.body.textContent).toContain("1 on this team is not visible to you.");
    expect(document.body.textContent).toContain("Henry Mockingham");
  });
});
