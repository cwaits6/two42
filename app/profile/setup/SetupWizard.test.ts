// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import type { Profile } from "@/lib/types";
import type { ProfileRecords } from "@/lib/integrations/records/labels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const writes: { table: string; values: Record<string, unknown>; column: string; id: string }[] = [];
const failing: { table?: string; times: number } = { times: Infinity };
const upserts: { table: string; rows: Record<string, unknown>[]; options: Record<string, unknown> }[] = [];
// What the claimed household record still holds after the clear.
const claimed: { kept: { id: string }[] } = { kept: [] };
const rpc = vi.fn(async () => ({ data: "f-new", error: null }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc,
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => ({
        eq: async (column: string, id: string) => {
          writes.push({ table, values, column, id });
          return { error: table === failing.table ? { code: "XX000" } : null };
        },
      }),
      select: () => ({
        eq: (column: string, id: string) => ({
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
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), uploadImage: vi.fn() }));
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
  failing.times = Infinity;
  upserts.length = 0;
  claimed.kept = [];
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

describe("the people in a household someone else placed them in", () => {
  const offered = () => document.body.textContent!.includes("People in your household");

  it.each(["child", "parent", "sibling", "other"] as const)("offers a %s nobody to add, and setup finishes", async (relationship) => {
    await mount({ ...PROFILE, relationship });
    for (let step = 0; step < 3; step++) await click("Continue");
    expect(document.body.textContent).toContain("You're in this household.");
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

describe("what setup says about gender", () => {
  it("says above the steps, and on the Gender step, how gender shows in the directory", async () => {
    await mount();
    expect(document.body.textContent).toContain(
      "Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves. Gender shows there only as Son or Daughter, for someone listed as a child in a household. Leave out anything you don't want shown.",
    );
    await click("Continue");
    expect(document.body.textContent).toContain(
      "Lets people filter the directory by Male or Female. If your household lists you as a child, your entry says Son or Daughter.",
    );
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
