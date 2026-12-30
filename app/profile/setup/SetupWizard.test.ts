// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import type { Profile } from "@/lib/types";
import type { ProfileRecords } from "@/lib/integrations/records/labels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const writes: { table: string; values: Record<string, unknown>; column: string; id: string }[] = [];
const failing: { table?: string; column?: string; times: number } = { times: Infinity };
/** A policy that filters the profile write out answers with no error and no row. */
const noRow = { profile: false };
/** What the profile reads as stored in; null when the read fails too. */
const stored: { profile: { family_id: string | null } | null } = { profile: { family_id: null } };
const upserts: { table: string; rows: Record<string, unknown>[]; options: Record<string, unknown> }[] = [];
// What the claimed household record still holds after the clear.
const claimed: { kept: { id: string }[] } = { kept: [] };
/** People whose family request the server refuses. */
const refused = new Set<string>();
const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) =>
  name === "family_link_ask_in_setup"
    ? { data: null, error: refused.has(args!._person_id as string) ? { code: "FL001" } : null }
    : { data: "f-new", error: null },
);
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc,
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => ({
        eq: (column: string, id: string) => {
          writes.push({ table, values, column, id });
          const error = table === failing.table || (failing.column ?? "") in values ? { code: "XX000" } : null;
          return Object.assign(Promise.resolve({ error }), {
            select: async () => ({ data: error ? null : noRow.profile ? [] : [{ id }], error }),
          });
        },
      }),
      select: () => ({
        eq: (column: string, id: string) => ({
          maybeSingle: async () => ({ data: stored.profile, error: stored.profile ? null : { code: "" } }),
          not: () => ({
            limit: async () => ({
              data: column === "claimed_profile_id" && id === "p1" ? claimed.kept : [],
              error: null,
            }),
          }),
        }),
      }),
      upsert: async (rows: Record<string, unknown>[], options: Record<string, unknown>) => {
        upserts.push({ table, rows, options });
        return { error: table === failing.table && failing.times-- > 0 ? { code: "XX000" } : null };
      },
    }),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("./actions", () => ({ forgetSetupRedirects: async () => {} }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), mintSignedUrls: vi.fn(), uploadImage: vi.fn() }));
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { SetupWizard } = await import("./SetupWizard");

const PROFILE = {
  id: "p1",
  first_name: "Ada",
  last_name: "Lovelace",
  family_id: "f1",
  relationship: "primary",
  birth_month: 12,
  birth_day: 10,
  birth_year: 1990,
} as Profile;

let root: Root;

async function mount(profile: Profile = PROFILE, records: ProfileRecords | null = null) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(SetupWizard, {
        profile,
        userEmail: "ada@example.test",
        householdName: "Lovelace Family",
        records,
      }),
    );
  });
}

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
async function click(name: string) {
  const found = [...document.querySelectorAll("button")].findLast((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`No button named ${name}`);
  await act(async () => found.click());
}
async function choose(id: string, option: string) {
  await act(async () => field(id).click());
  const found = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === option);
  if (!found) throw new Error(`No option ${option}`);
  await act(async () => (found as HTMLElement).click());
}
async function type(id: string, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field(id), value);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  writes.length = 0;
  failing.table = undefined;
  failing.column = undefined;
  failing.times = Infinity;
  upserts.length = 0;
  noRow.profile = false;
  stored.profile = { family_id: null };
  claimed.kept = [];
  refused.clear();
  vi.clearAllMocks();
  vi.stubGlobal("scrollTo", () => {});
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("finishing the setup wizard", () => {
  it("sends no retired hide setting with the values they covered", async () => {
    await mount({ ...PROFILE, birth_month: null, birth_day: null, birth_year: null });
    await click("Continue");
    await click("Continue");
    await type("phone_mobile", "(512) 555-0199");
    await click("Continue");
    await click("Continue");
    await type("occupation", "Teacher");
    await click("Finish setup");

    const profileWrite = writes.find((w) => w.table === "profiles")!;
    expect(profileWrite.values).toMatchObject({ phone_mobile: "+15125550199", occupation: "Teacher" });
    expect(Object.keys(profileWrite.values).filter((k) => k.startsWith("hide_"))).toEqual(["hide_email"]);
  });
});

describe("saving the listed household people again", () => {
  it("sends each person under the same key, for the database to skip one it already holds", async () => {
    failing.table = "family_members";
    failing.times = 1;
    await mount({ ...PROFILE, birth_month: null, birth_day: null, birth_year: null });
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Add child");
    await type("add_first_name", "lily");
    await click("Continue");
    await click("Finish setup");
    expect(toast.error).toHaveBeenCalled();
    await click("Finish setup");

    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
    expect(upserts).toHaveLength(2);
    const [first, second] = upserts;
    expect(first.rows).toHaveLength(1);
    expect(first.rows[0]).toMatchObject({ family_id: "f1", first_name: "Lily", relationship: "child" });
    expect(first.rows[0].setup_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(second.rows).toEqual(first.rows);
    for (const sent of upserts) {
      expect(sent.options).toEqual({ onConflict: "org_id,family_id,setup_key", ignoreDuplicates: true });
    }
  });
});

describe("adding a household in the setup wizard", () => {
  it("creates it through create_own_household and finishes in it", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches: [] })));
    await mount({ ...PROFILE, family_id: null });
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Find my household");
    await click("Add household");

    expect(rpc).toHaveBeenCalledWith("create_own_household", { _family_name: "Lovelace Family" });
    expect(document.body.textContent).toContain("Household added.");

    await click("Continue");
    await click("Finish setup");

    expect(writes.find((w) => w.table === "profiles")!.values).toMatchObject({ family_id: "f-new" });
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("lets whoever adds it list people, whatever relationship an earlier household left", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches: [] })));
    await mount({ ...PROFILE, family_id: null, relationship: "child" });
    for (let step = 0; step < 3; step++) await click("Continue");
    await click("Find my household");
    await click("Add household");
    expect(document.body.textContent).toContain("People in your household");
  });
});

describe("joining a household that was found", () => {
  const MATCHES = [
    { id: "f2", family_name: "Lovelace Family", members: [{ name: "Grace", relationship: "primary" }] },
    { id: "f3", family_name: "Lovelace Family", members: [] },
  ];
  const text = () => document.body.textContent!;
  const hasButton = (name: string) => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === name);
  const dialog = () => document.querySelector('[role="dialog"]');
  const profileWrite = () => writes.filter((w) => w.table === "profiles" && "family_id" in w.values).at(-1)?.values;

  async function find() {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches: MATCHES })));
    await mount({ ...PROFILE, family_id: null });
    for (let step = 0; step < 3; step++) await click("Continue");
    await click("Find my household");
  }
  async function join() {
    await find();
    await act(async () => field("household").click());
  }
  async function joinAsSpouseWithLily() {
    await join();
    await choose("relationship", "Spouse");
    await click("Add child");
    await type("add_first_name", "Lily");
    await click("Add child");
  }
  async function finish() {
    await click("Continue");
    await click("Finish setup");
  }

  it("asks for the relationship, with nothing chosen and no Primary", async () => {
    await join();
    expect(field("relationship").textContent).toContain("Choose a relationship");
    expect(text()).toContain("Choose Child if you live with your parents, whatever your age.");
    expect(text()).not.toContain("You're in this household.");
    expect(document.activeElement).toBe(field("relationship"));
    expectRequiredConvention();
    await act(async () => field("relationship").click());
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual([
      "Child",
      "Spouse",
      "Parent",
      "Sibling",
      "Other",
    ]);
  });

  it("stays on the step with an error until one is chosen", async () => {
    await join();
    await click("Continue");
    expect(document.getElementById("relationship-error")?.textContent).toBe("Choose your relationship.");
    expect(document.activeElement).toBe(field("relationship"));
    expect(hasButton("Finish setup")).toBe(false);
    await choose("relationship", "Child");
    expect(document.getElementById("relationship-error")).toBeNull();
    await click("Continue");
    expect(hasButton("Finish setup")).toBe(true);
  });

  it.each([
    ["Child", "child", false],
    ["Spouse", "spouse", true],
    ["Parent", "parent", false],
    ["Sibling", "sibling", false],
    ["Other", "other", false],
  ])("saves %s with the household, and shows who lives there to a Spouse only", async (label, stored, adds) => {
    await join();
    expect(text()).not.toContain("People in your household");
    await choose("relationship", label);
    expect(text().includes("People in your household")).toBe(adds);
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f2", relationship: stored });
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("goes back to the households found, with neither chosen", async () => {
    await join();
    await choose("relationship", "Child");
    await click("Choose a different household");
    expect(dialog()).toBeNull();
    expect(text()).toContain("Is one of these your household?");
    expect(field("relationship")).toBeNull();
    await click("Continue");
    expect(document.getElementById("household-error")).not.toBeNull();
    await act(async () => field("household").click());
    expect(field("relationship").textContent).toContain("Choose a relationship");
  });

  it("offers their own household beside the ones found, and no way back from it", async () => {
    await find();
    expect(hasButton("Add a new household")).toBe(false);
    expect(text()).toContain("For a home of your own. You can add the people you live with next.");
    await click("I have my own household");
    expect(rpc).toHaveBeenCalledWith("create_own_household", { _family_name: "Lovelace Family" });
    expect(text()).toContain("Household added.");
    expect(field("relationship")).toBeNull();
    expect(hasButton("Choose a different household")).toBe(false);
    expect(text()).toContain("People in your household");
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f-new" });
    expect(profileWrite()).not.toHaveProperty("relationship");
  });

  const CHANGES: [string, () => Promise<void>][] = [
    ["the relationship", () => choose("relationship", "Child")],
    ["the household", () => click("Choose a different household")],
  ];

  it.each(CHANGES)("asks before a change of %s clears the people entered, and Cancel keeps it all", async (_what, change) => {
    await joinAsSpouseWithLily();
    await change();
    expect(dialog()?.textContent).toContain("Remove the people you added?");
    expect(dialog()?.textContent).toContain("The people you entered here won't be saved.");
    await click("Cancel");
    expect(field("relationship").textContent).toContain("Spouse");
    expect(text()).toContain("Lily");
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f2", relationship: "spouse" });
    expect(upserts[0].rows).toEqual([expect.objectContaining({ family_id: "f2", first_name: "Lily" })]);
  });

  it("clears them for a new relationship, and saves nobody", async () => {
    await joinAsSpouseWithLily();
    await choose("relationship", "Child");
    await click("Remove them");
    expect(field("relationship").textContent).toContain("Child");
    await choose("relationship", "Spouse");
    expect(text()).not.toContain("Lily");
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f2", relationship: "spouse" });
    expect(upserts).toHaveLength(0);
  });

  it("clears them for a different household, and saves nobody", async () => {
    await joinAsSpouseWithLily();
    await click("Choose a different household");
    await click("Remove them");
    expect(text()).toContain("Is one of these your household?");
    await click("Join this household");
    await choose("relationship", "Spouse");
    expect(text()).not.toContain("Lily");
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f3" });
    expect(upserts).toHaveLength(0);
  });

  it.each(CHANGES)("changes %s without asking when nobody was added, and drops an open form", async (_what, change) => {
    await join();
    await choose("relationship", "Spouse");
    await click("Add child");
    expectRequiredConvention();
    await type("add_first_name", "Lily");
    await change();
    expect(dialog()).toBeNull();
    expect(field("add_first_name")).toBeNull();
  });

  it("holds the join once Finish setup stored it, and keeps the people already stored", async () => {
    failing.table = "family_members";
    failing.times = 1;
    stored.profile = { family_id: "f2" };
    await joinAsSpouseWithLily();
    await finish();
    expect(toast.error).toHaveBeenCalled();
    await click("Back");
    expect(field("relationship").hasAttribute("disabled") || field("relationship").hasAttribute("data-disabled")).toBe(true);
    expect(hasButton("Choose a different household")).toBe(false);
    expect(text()).toContain("You're in this household.");
    expect(hasButton("Remove")).toBe(true);
    await click("Continue");
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    failing.table = "profiles";
    failing.times = Infinity;
    await click("Finish setup");
    failing.table = undefined;
    await click("Finish setup");
    expect(upserts.at(-1)!.rows).toEqual([expect.objectContaining({ first_name: "Lily" })]);
  });

  it("keeps the join held once people are stored, whatever the profile reads afterwards", async () => {
    failing.column = "setup_completed";
    stored.profile = { family_id: "f9" };
    await joinAsSpouseWithLily();
    await finish();
    failing.column = undefined;
    failing.table = "profiles";
    await click("Finish setup");
    await click("Back");
    expect(hasButton("Choose a different household")).toBe(false);
  });

  it.each([
    ["the join was stored although its answer was lost", { family_id: "f2" }],
    ["nobody can say whether it was stored", null],
  ])("holds the join when %s, and Finish setup still sends it", async (_case, profile) => {
    failing.table = "profiles";
    stored.profile = profile;
    await join();
    await choose("relationship", "Child");
    await finish();
    expect(toast.error).toHaveBeenCalled();
    await click("Back");
    expect(hasButton("Choose a different household")).toBe(false);
    failing.table = undefined;
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f2", relationship: "child" });
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("lets the join change again on going back, once the server says it wasn't stored", async () => {
    failing.table = "profiles";
    stored.profile = null;
    await join();
    await choose("relationship", "Parent");
    await finish();
    await click("Back");
    expect(hasButton("Choose a different household")).toBe(false);
    await click("Continue");
    stored.profile = { family_id: null };
    await click("Back");
    expect(hasButton("Choose a different household")).toBe(true);
    failing.table = undefined;
    await choose("relationship", "Child");
    await finish();
    expect(profileWrite()).toMatchObject({ family_id: "f2", relationship: "child" });
  });

  it("clears a removed spouse's anniversary with them", async () => {
    const addSpouse = async () => {
      await click("Add spouse");
      await type("add_first_name", "Grace");
      await click("Add spouse");
    };
    await join();
    await choose("relationship", "Spouse");
    await addSpouse();
    await choose("anniversary_month", "October");
    await type("anniversary_day", "3");
    await type("anniversary_year", "2009");
    await choose("relationship", "Child");
    await click("Remove them");
    await choose("relationship", "Spouse");
    await addSpouse();
    expect(field("anniversary_month").textContent).not.toContain("October");
    expect(field("anniversary_day").value).toBe("");
    expect(field("anniversary_year").value).toBe("");
  });

  it("can still change the join when the profile itself wasn't stored", async () => {
    noRow.profile = true;
    await join();
    await choose("relationship", "Child");
    await finish();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    await click("Back");
    expect(hasButton("Choose a different household")).toBe(true);
  });
});

describe("the people in a household someone else placed them in", () => {
  const offered = () => document.body.textContent!.includes("People in your household");

  it.each(["child", "parent", "sibling", "other"] as const)("offers a %s nobody to add, and setup finishes", async (relationship) => {
    await mount({ ...PROFILE, relationship });
    for (let step = 0; step < 3; step++) await click("Continue");
    expect(document.body.textContent).toContain("You're in this household.");
    expect(field("relationship")).toBeNull();
    expect(offered()).toBe(false);
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim().startsWith("Add "))).toBe(false);
    await click("Continue");
    await click("Finish setup");
    expect(upserts).toHaveLength(0);
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("offers it to a spouse", async () => {
    await mount({ ...PROFILE, relationship: "spouse" });
    for (let step = 0; step < 3; step++) await click("Continue");
    expect(offered()).toBe(true);
  });
});

describe("choosing No date in the setup wizard", () => {
  it("clears the whole birthday, on the profile and the household record it claimed", async () => {
    await mount();
    await choose("birth_month", "No date");

    expect(field("birth_day").value).toBe("");
    expect(field("birth_year").value).toBe("");

    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    const cleared = { birth_month: null, birth_day: null, birth_year: null };
    expect(writes[0]).toEqual({ table: "family_members", values: cleared, column: "claimed_profile_id", id: "p1" });
    expect(writes[1]).toMatchObject({ table: "profiles", values: cleared, id: "p1" });
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("leaves the claimed household record alone when the profile had no birthday to clear", async () => {
    await mount({ ...PROFILE, birth_month: null, birth_day: null, birth_year: null });
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(writes.map((w) => w.table)).toEqual(["profiles", "profiles"]);
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("doesn't write the profile when the claimed household record's birthday can't be cleared", async () => {
    failing.table = "family_members";
    await mount();
    await choose("birth_month", "No date");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(writes.map((w) => w.table)).toEqual(["family_members"]);
  });

  it("finishes setup and says the household still lists the birthday when the record's clear wrote nothing", async () => {
    claimed.kept = [{ id: "fm1" }];
    await mount();
    await choose("birth_month", "No date");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(toast.info).toHaveBeenCalledWith(
      "Profile set up. The household still lists this birthday. A church admin can remove it.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(writes.some((w) => "setup_completed" in w.values)).toBe(true);
  });

  it("leaves the claimed household record alone when the birthday is kept", async () => {
    await mount();
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(writes.map((w) => w.table)).toEqual(["profiles", "profiles"]);
  });

  it("clears the whole anniversary, and writes none", async () => {
    await mount();
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Add spouse");
    await type("add_first_name", "Grace");
    await click("Add spouse");
    await choose("anniversary_month", "October");
    await type("anniversary_day", "3");
    await type("anniversary_year", "2009");
    await choose("anniversary_month", "No date");

    expect(field("anniversary_day").value).toBe("");
    expect(field("anniversary_year").value).toBe("");

    await click("Continue");
    await click("Finish setup");

    expect(writes.some((w) => w.table === "family_units")).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });
});

describe("the Gender step", () => {
  it("saves no gender when they skip it", async () => {
    await mount({ ...PROFILE, gender: "male" });
    await click("Continue");
    await click("Skip");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(writes.find((w) => w.table === "profiles")!.values).toMatchObject({ gender: null });
  });

  it("saves the choice they press", async () => {
    await mount({ ...PROFILE, gender: null });
    await click("Continue");
    await click("Female");
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    expect(writes.find((w) => w.table === "profiles")!.values).toMatchObject({ gender: "female" });
  });
});

describe("the question about family", () => {
  const found = (id: string, name: string, relationship: string, over = {}) => ({
    id,
    name,
    relationship,
    can_link: true,
    in_family: false,
    ...over,
  });
  const HOME = {
    id: "h1",
    family_name: "Hill House",
    members: [found("ann", "Ann Lovelace", "primary"), found("bob", "Bob Lovelace", "spouse"), found("cy", "Cy Lovelace", "child")],
  };
  const LAKE = { id: "h2", family_name: "Lake House", members: [found("dee", "Dee Lovelace", "other")] };
  const QUESTION = "Are you related to anyone here?";
  const FAILED = "Couldn't send your family request. You can add family in My profile.";
  const text = () => document.body.textContent!;

  async function ask(matches: object[] = [HOME], profile: Partial<Profile> = {}) {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches })));
    await mount({ ...PROFILE, family_id: null, ...profile });
    for (let step = 0; step < 3; step++) await click("Continue");
    await click("Find my household");
    if (matches.length > 0) await click("I have my own household");
  }
  const group = (person: string) => document.querySelector(`[role="group"][aria-label="${person}"]`)!;
  const side = (person: string, label: string) =>
    [...group(person).querySelectorAll("button")].find((b) => b.textContent === label)!;
  const pick = (person: string, label: string) => act(async () => side(person, label).click());
  const pressed = () =>
    [...document.querySelectorAll('[role="group"] [aria-pressed="true"]')].map(
      (b) => `${b.closest('[role="group"]')!.getAttribute("aria-label")}: ${b.textContent}`,
    );
  const showsAs = () => [...document.querySelectorAll('p[aria-hidden="false"]')].map((p) => p.textContent);
  const asked = () => rpc.mock.calls.filter(([name]) => name === "family_link_ask_in_setup").map(([, args]) => args);
  async function finish() {
    await click("Continue");
    await click("Finish setup");
  }

  it("asks under Household added., above the people in the household, naming the Primary and Spouse only", async () => {
    await ask();
    expect(text().indexOf("Household added.")).toBeLessThan(text().indexOf(QUESTION));
    expect(text().indexOf(QUESTION)).toBeLessThan(text().indexOf("People in your household"));
    expect(text()).toContain(
      "Optional. If your parent or grown child is in two42, choose them here. They show as family in the directory after they accept.",
    );
    expect([...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual([
      "Ann Lovelace",
      "Bob Lovelace",
    ]);
    expect(pressed()).toEqual([]);
    expect(text()).not.toContain("Hill House");
    expect([...document.querySelectorAll("button")].map((b) => b.textContent?.trim())).not.toContain("Skip");
  });

  it("names each household when it lists two", async () => {
    await ask([HOME, LAKE]);
    expect([...document.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Hill House", "Lake House"]);
  });

  it("doesn't ask when no household was found, after joining one, or in a household already", async () => {
    await ask([]);
    await click("Add household");
    expect(text()).not.toContain(QUESTION);
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches: [HOME] })));
    await mount({ ...PROFILE, family_id: null });
    for (let step = 0; step < 3; step++) await click("Continue");
    await click("Find my household");
    expect(text()).not.toContain(QUESTION);
    await click("Join this household");
    expect(text()).not.toContain(QUESTION);
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    await mount();
    for (let step = 0; step < 3; step++) await click("Continue");
    expect(text()).not.toContain(QUESTION);
  });

  it("chooses with a tap, changes with the other and clears with a second", async () => {
    await ask();
    await pick("Ann Lovelace", "My parent");
    expect(pressed()).toEqual(["Ann Lovelace: My parent"]);
    await pick("Ann Lovelace", "My child");
    expect(pressed()).toEqual(["Ann Lovelace: My child"]);
    await pick("Ann Lovelace", "My child");
    expect(pressed()).toEqual([]);
  });

  it("says once for each household how the person will show, in room the line always takes", async () => {
    await ask([HOME, LAKE], { gender: "female" });
    expect(document.querySelectorAll('p[aria-hidden="true"].invisible')).toHaveLength(2);
    expect(showsAs()).toEqual([]);
    await pick("Ann Lovelace", "My parent");
    await pick("Bob Lovelace", "My parent");
    expect(showsAs()).toEqual(["You'll show as their daughter."]);
    await pick("Ann Lovelace", "My parent");
    await pick("Bob Lovelace", "My child");
    expect(showsAs()).toEqual([]);
    expect(document.querySelectorAll('p[aria-hidden="true"].invisible')).toHaveLength(2);
  });

  it("follows a gender changed on the way back, and keeps the choices", async () => {
    await ask([HOME], { gender: "male" });
    await pick("Ann Lovelace", "My parent");
    expect(showsAs()).toEqual(["You'll show as their son."]);
    await click("Back");
    await click("Back");
    await click("Male");
    await click("Continue");
    await click("Continue");
    expect(pressed()).toEqual(["Ann Lovelace: My parent"]);
    expect(showsAs()).toEqual(["You'll show as their child."]);
  });

  it("sends nothing before Finish setup, then one request for each choice and none for a cleared one", async () => {
    await ask([HOME, LAKE]);
    await pick("Ann Lovelace", "My parent");
    await pick("Bob Lovelace", "My parent");
    await pick("Bob Lovelace", "My parent");
    await pick("Dee Lovelace", "My child");
    await click("Continue");
    expect(asked()).toEqual([]);
    await click("Finish setup");
    expect(asked()).toEqual([
      { _person_id: "ann", _asked_is: "parent", _last_name: "Lovelace" },
      { _person_id: "dee", _asked_is: "child", _last_name: "Lovelace" },
    ]);
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("goes on with nothing chosen", async () => {
    await ask();
    await finish();
    expect(asked()).toEqual([]);
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
  });

  it("sends nothing when setup itself doesn't save", async () => {
    failing.column = "setup_completed";
    await ask();
    await pick("Ann Lovelace", "My parent");
    await finish();
    expect(asked()).toEqual([]);
  });

  it("finishes when requests can't be saved, and says so once in the same message", async () => {
    refused.add("ann").add("bob");
    await ask();
    await pick("Ann Lovelace", "My parent");
    await pick("Bob Lovelace", "My parent");
    await finish();
    expect(toast.info.mock.calls).toEqual([[`Profile set up. ${FAILED}`]]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("puts that line after one that already follows Profile set up.", async () => {
    refused.add("ann");
    claimed.kept = [{ id: "fm1" }];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ matches: [HOME] })));
    await mount({ ...PROFILE, family_id: null });
    await choose("birth_month", "No date");
    for (let step = 0; step < 3; step++) await click("Continue");
    await click("Find my household");
    await click("I have my own household");
    await pick("Ann Lovelace", "My parent");
    await finish();
    expect(toast.info).toHaveBeenCalledOnce();
    expect(toast.info.mock.calls[0][0]).toMatch(new RegExp(`^Profile set up\\. .*birthday.* ${FAILED.replaceAll(".", "\\.")}$`));
  });
});

describe("what setup says about gender", () => {
  it("says above the steps, and on the Gender step, how gender shows in the directory", async () => {
    await mount();
    expect(document.body.textContent).toContain(
      "Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves. Gender shows there only as Son or Daughter, for someone listed as a child in a household or under Family. Leave out anything you don't want shown.",
    );
    await click("Continue");
    expect(document.body.textContent).toContain(
      "Lets people filter the directory by Male or Female. If a household or a Family section lists you as a child, your entry says Son or Daughter.",
    );
  });

  it("says one line instead on the Household step, and the whole notice again on Work", async () => {
    await mount();
    for (let step = 0; step < 3; step++) await click("Continue");
    expect(document.body.textContent).toContain("Everything you add here shows in the directory, except a birth year.");
    expect(document.body.textContent).not.toContain("Leave out anything you don't want shown.");
    await click("Continue");
    expect(document.body.textContent).toContain("Leave out anything you don't want shown.");
  });

  it("keeps Child for a child just added on the Household step, whatever the gender of the person adding them", async () => {
    await mount({ ...PROFILE, gender: "male" });
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Add child");
    await type("add_first_name", "Lily");
    await click("Add child");

    const row = [...document.querySelectorAll("li")].find((li) => li.textContent?.includes("Lily"))!;
    expect(row.querySelector("span span:last-child")?.textContent).toBe("Child");
  });
});

describe("details locked by the church's records", () => {
  const LOCKED: ProfileRecords = {
    settings: { name: "locked", gender: "locked" },
    values: {
      name: { state: "records", churchValue: { first_name: "Ada", last_name: "Lovelace" } },
      gender: { state: "records", churchValue: { gender: "female" } },
    },
    noticeDue: false,
  };

  it("shows the name and gender as managed by the church and leaves them out of the save", async () => {
    await mount({ ...PROFILE, gender: "female" }, LOCKED);
    expectRequiredConvention();
    expect(document.querySelector('[data-slot="required-legend"]')).toBeNull();
    expect(document.querySelector("input#first_name")).toBeNull();
    expect(document.body.textContent).toContain("Managed by your church");
    await click("Continue");
    expect(document.body.textContent).toContain("Managed by your church");
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Female")).toBe(false);
    await click("Continue");
    await click("Continue");
    await click("Continue");
    await click("Finish setup");

    const values = writes.find((w) => w.table === "profiles")!.values;
    for (const key of ["first_name", "last_name", "gender"]) expect(values).not.toHaveProperty(key);
  });
});

describe("sharing details with the church office in the setup wizard", () => {
  async function mountShared(share: { churchName: string; consented: boolean } | null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(SetupWizard, { profile: PROFILE, userEmail: "ada@example.test", householdName: "Lovelace Family", share }),
      );
    });
    await click("Continue");
    await click("Continue");
  }
  async function finish() {
    await click("Continue");
    await click("Continue");
    await click("Finish setup");
  }

  it("shows the box unticked on the Contact step, and sends the choice once the profile is saved", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await mountShared({ churchName: "Sample Church", consented: false });
    expect(document.body.textContent).toContain("Share my details with Sample Church's office");
    expect(field("share_details").checked).toBe(false);
    await act(async () => field("share_details").click());
    await finish();

    expect(writes.at(-1)).toMatchObject({ table: "profiles", values: { setup_completed: true } });
    expect(fetchMock).toHaveBeenCalledWith("/api/church-records/intake", expect.objectContaining({ body: '{"share":true}' }));
  });

  it("sends nothing when left unticked, and shows no box when the church doesn't ask", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await mountShared({ churchName: "Sample Church", consented: false });
    await finish();
    await act(async () => root.unmount());
    await mountShared(null);
    expect(document.getElementById("share_details")).toBeNull();
    await finish();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a consent from sign-up ticked, and withdraws it when unticked", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await mountShared({ churchName: "Sample Church", consented: true });
    expect(field("share_details").checked).toBe(true);
    await act(async () => field("share_details").click());
    await finish();
    expect(fetchMock).toHaveBeenCalledWith("/api/church-records/intake", expect.objectContaining({ body: '{"share":false}' }));
  });

  it("stays on setup with an error when a withdrawal isn't confirmed, so Finish can try again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    await mountShared({ churchName: "Sample Church", consented: true });
    await act(async () => field("share_details").click());
    await finish();
    expect(writes.some((w) => "setup_completed" in w.values)).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(document.body.textContent).toContain("Finish setup");
  });

  it("finishes setup when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await mountShared({ churchName: "Sample Church", consented: false });
    await act(async () => field("share_details").click());
    await finish();
    expect(toast.success).toHaveBeenCalledWith("Profile set up.");
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("required fields in the setup wizard", () => {
  it("opens About you with the legend above the photo, and announces each starred field", async () => {
    await mount();
    expect(document.querySelector('[data-slot="required-legend"]')).not.toBeNull();
    expectRequiredConvention();
  });
});
