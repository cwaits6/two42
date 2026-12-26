// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HasLogin } from "@/lib/household";
import type { FamilyMember, FamilyUnit, Profile } from "@/lib/types";
import type { ProfileRecords } from "@/lib/integrations/records/labels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), uploadImage: vi.fn() }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { HouseholdClient } = await import("./HouseholdClient");
const { householdFieldErrors } = await import("@/app/api/household/householdUpdates");

const ME = { id: "me", first_name: "Ada", last_name: "Okafor", relationship: "primary" } as Profile;
const FAMILY = {
  id: "f1",
  family_name: "Okafor",
  state: "TX",
  postal_code: "78701",
  anniversary_month: 10,
  anniversary_day: 3,
  anniversary_year: 2009,
} as FamilyUnit;

let root: Root;
const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

async function mount(
  family = FAMILY,
  householdProfiles: (Profile & Partial<HasLogin>)[] = [],
  records: { householdRecords?: Record<string, ProfileRecords>; householdDetailRecords?: ProfileRecords | null } = {},
  me: Profile = ME,
  initialFamilyMembers: FamilyMember[] = [],
) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(HouseholdClient, {
        currentProfile: me,
        family,
        initialFamilyMembers,
        householdProfiles: householdProfiles.map((p) => ({ has_login: true, ...p })),
        today: "2026-11-26",
        onEditSelf: () => {},
        ...records,
      }),
    );
  });
}

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const message = (id: string) => {
  const describedBy = field(id).getAttribute("aria-describedby");
  return describedBy ? document.getElementById(describedBy)?.textContent : undefined;
};
async function type(id: string, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field(id), value);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function chooseNoDate() {
  await act(async () => field("anniversary_month").click());
  const noDate = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === "No date");
  await act(async () => (noDate as HTMLElement).click());
}
const save = () => act(async () => document.querySelector("form")!.requestSubmit());
const savedBody = () =>
  JSON.parse((fetchMock.mock.calls as unknown as [string, RequestInit][])[0][1].body as string);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("saving household details", () => {
  it("marks an invalid state and ZIP on their fields, focuses the first, and sends nothing", async () => {
    await mount();
    await type("state", "ZZ");
    await type("postal_code", "12");
    await save();

    expect(field("state").getAttribute("aria-invalid")).toBe("true");
    expect(message("state")).toBe("Enter a 2-letter state, like TX.");
    expect(field("postal_code").getAttribute("aria-invalid")).toBe("true");
    expect(message("postal_code")).toBe("Enter a 5-digit ZIP code, or ZIP+4.");
    expect(document.activeElement).toBe(field("state"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("marks a blank household name, and clears the message once it is edited", async () => {
    await mount();
    await type("family_name", " ");
    await save();
    expect(message("family_name")).toBe("Enter a household name.");
    expect(document.activeElement).toBe(field("family_name"));

    await type("family_name", "Okafor");
    expect(field("family_name").hasAttribute("aria-invalid")).toBe(false);
  });

  it("marks an invalid home phone on its field and sends nothing", async () => {
    await mount();
    await type("phone_home", "12");
    await save();

    expect(field("phone_home").getAttribute("aria-invalid")).toBe("true");
    expect(message("phone_home")).toBe("Enter a valid phone number.");
    expect(document.activeElement).toBe(field("phone_home"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("doesn't judge or send a home phone hidden behind a spouse's number", async () => {
    const spouse = { id: "sp", first_name: "Obi", last_name: "Okafor", relationship: "spouse" } as Profile;
    await mount({ ...FAMILY, phone_home: "555-0105", phone_profile_id: "sp" }, [spouse]);
    expect(field("phone_home")).toBeNull();
    await save();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(savedBody()).not.toHaveProperty("phone_home");
  });

  it("marks fields in the order the shared rule lists them, so focus lands on the first on screen", async () => {
    await mount();
    await type("family_name", " ");
    await type("state", "ZZ");
    await type("postal_code", "12");
    await type("phone_home", "12");
    await type("anniversary_day", "");
    await type("anniversary_year", "1800");
    await save();

    const marked = [...document.querySelectorAll('[aria-invalid="true"]')].map((el) => el.id);
    expect(marked).toEqual(
      Object.keys(
        householdFieldErrors({
          family_name: " ",
          state: "ZZ",
          postal_code: "12",
          phone_home: "12",
          anniversary_month: "10",
          anniversary_day: "",
          anniversary_year: "1800",
        }),
      ),
    );
    expect(marked).toHaveLength(6);
    expect(document.activeElement).toBe(field("family_name"));
  });

  it("still marks a month with no day", async () => {
    await mount();
    await type("anniversary_day", "");
    await save();

    expect(message("anniversary_day")).toBe("Enter the day of the anniversary.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes a date's message away with the date for No date", async () => {
    await mount();
    await type("anniversary_day", "");
    await save();
    expect(field("anniversary_day").getAttribute("aria-invalid")).toBe("true");

    await chooseNoDate();
    expect(field("anniversary_day").hasAttribute("aria-invalid")).toBe(false);
    expect(document.body.textContent).not.toContain("Enter the day of the anniversary.");
  });

  it("moves focus back to the first invalid field when a second save finds the same one", async () => {
    await mount();
    await type("state", "ZZ");
    await save();
    await act(async () => field("postal_code").focus());
    await save();

    expect(document.activeElement).toBe(field("state"));
  });

  it("clears the anniversary for No date", async () => {
    await mount();
    await chooseNoDate();
    await save();

    expect(savedBody()).toMatchObject({ anniversary_month: "", anniversary_day: "", anniversary_year: "" });
    expect(toast.success).toHaveBeenCalledWith("Household saved.");
  });

  it("says the save failed when the server refuses it or can't be reached", async () => {
    await mount();
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await save();
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save the household. Try again.");

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await save();
    expect(toast.error).toHaveBeenLastCalledWith(
      "Couldn't save the household. Check your connection and try again.",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("names the household it opened on, and says so when that household changed", async () => {
    await mount();
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 409 }));
    await save();
    expect(savedBody()).toMatchObject({ household_id: "f1" });
    expect(toast.error).toHaveBeenLastCalledWith("Your household changed. Go back and open it again.");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("details from the church's records", () => {
  const SPOUSE = {
    id: "spouse",
    first_name: "Ben",
    last_name: "Okafor",
    relationship: "spouse",
    role: "member",
    family_id: "f1",
  } as Profile;

  it("shows a spouse's locked name as managed by the church, with no field to edit it", async () => {
    await mount(FAMILY, [SPOUSE], {
      householdRecords: {
        spouse: {
          settings: { name: "locked" },
          values: { name: { state: "records", churchValue: { first_name: "Ben", last_name: "Okafor" } } },
          noticeDue: false,
        },
      },
    });
    const edit = document.querySelector('[aria-label="Edit Ben Okafor"]') as HTMLButtonElement;
    await act(async () => edit.click());
    expect(document.body.textContent).toContain("Managed by your church");
    expect(document.querySelector("input#first_name")).toBeNull();
  });

  it("puts a changed anniversary back to the church's value", async () => {
    await mount(FAMILY, [], {
      householdDetailRecords: {
        settings: { anniversary: "member" },
        values: {
          anniversary: {
            state: "changed",
            churchValue: { anniversary_month: 6, anniversary_day: 1, anniversary_year: 1985 },
          },
        },
        noticeDue: false,
      },
    });
    expect(document.body.textContent).toContain("Changed in two42");
    const back = [...document.querySelectorAll("button")].find((b) => b.textContent === "Use your church's value")!;
    await act(async () => back.click());
    expect(savedBody()).toEqual({ anniversary_month: "6", anniversary_day: "1", anniversary_year: "1985", household_id: "f1" });
    expect(toast.success).toHaveBeenCalledWith("Your church's value is back.");
    expect(field("anniversary_day").value).toBe("1");
  });

  it("puts a changed address back to the church's value, and shows a home phone from the records", async () => {
    await mount(FAMILY, [], {
      householdDetailRecords: {
        settings: { address: "member", phone_home: "member" },
        values: {
          address: {
            state: "changed",
            churchValue: { address_line1: "505 Example Drive", address_line2: null, city: "Springfield", state: "IL", postal_code: "62703" },
          },
          phone_home: { state: "records", churchValue: { phone_home: "+15550105" } },
        },
        noticeDue: false,
      },
    });
    expect(document.body.textContent).toContain("From your church's records");
    const back = [...document.querySelectorAll("button")].find((b) => b.textContent === "Use your church's value")!;
    await act(async () => back.click());
    expect(savedBody()).toEqual({
      address_line1: "505 Example Drive",
      address_line2: "",
      city: "Springfield",
      state: "IL",
      postal_code: "62703",
      household_id: "f1",
    });
    expect(field("address_line1").value).toBe("505 Example Drive");
  });
});

describe("household details for someone who can't change them", () => {
  const CHILD = { ...ME, relationship: "child" } as Profile;
  const spouse = { id: "sp", first_name: "Obi", last_name: "Okafor", relationship: "spouse", phone_mobile: "+15125550105" } as Profile;
  const HOME = { ...FAMILY, address_line1: "12 Elm St", city: "Austin", phone_home: "+15125550100" } as FamilyUnit;

  it("shows the details as text, with no form, fields or Save", async () => {
    await mount(HOME, [spouse], {}, CHILD);

    expect(document.querySelector("form")).toBeNull();
    for (const id of ["family_name", "address_line1", "state", "postal_code", "phone_home", "phone_choice", "anniversary_month"]) {
      expect(field(id)).toBeNull();
    }
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Save household");
    expect(text).not.toContain("Use your church's value");
    expect(text).toContain("Okafor");
    expect(text).toContain("12 Elm St");
    expect(text).toContain("Austin, TX 78701");
    expect(text).toContain("(512) 555-0100");
    expect(text).toContain("Shared home phone");
    expect(text).toContain("October 3, 2009");
  });

  it("shows a spouse's mobile as the household phone, with their name", async () => {
    await mount({ ...HOME, phone_profile_id: "sp" }, [spouse], {}, CHILD);

    const text = document.body.textContent ?? "";
    expect(text).toContain("(512) 555-0105");
    expect(text).toContain("Obi's mobile");
    expect(text).not.toContain("(512) 555-0100");
  });

  it("says None for a detail the household hasn't filled in", async () => {
    await mount({ id: "f1", family_name: "Okafor" } as FamilyUnit, [], {}, CHILD);

    const values = [...document.querySelectorAll("dd")].map((dd) => dd.textContent);
    expect(values).toEqual(["Okafor", "None", "None", "None"]);
  });

  it("keeps the form and Save for a spouse", async () => {
    await mount(HOME, [], {}, { ...ME, relationship: "spouse" } as Profile);

    expect(document.querySelector("form")).not.toBeNull();
    expect(document.body.textContent).toContain("Save household");
  });
});

describe("a member without an account in the household", () => {
  const ELI = { id: "eli", first_name: "Eli", last_name: "Okafor", relationship: "child", has_login: false } as Profile & HasLogin;
  const NIA = { id: "l1", first_name: "Nia", last_name: "Okafor", relationship: "child" } as FamilyMember;
  const HELP = "Only a church admin can take a member marked No account out of the household.";
  const card = (title: string) =>
    [...document.querySelectorAll('[data-slot="card"]')].find((c) => c.querySelector("h2")?.textContent === title)!;
  const labels = () => [...card("Others in your household").querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));

  it.each(["primary", "spouse"])("shows once under Others, marked No account, with Edit and no Remove for the %s", async (relationship) => {
    await mount(FAMILY, [ELI], {}, { ...ME, relationship } as Profile, [NIA]);
    const others = card("Others in your household");
    expect(others.textContent).toContain("Eli OkaforChildNo account");
    expect(card("Members with an account").textContent).not.toContain("Eli");
    expect(card("Members with an account").textContent).toContain("No one else in your household has an account yet.");
    expect(others.textContent).toContain(HELP);
    expect(labels()).toContain("Edit Eli Okafor");
    expect(labels()).not.toContain("Remove Eli Okafor");
    expect(labels()).toContain("Remove Nia Okafor");
  });

  it("opens the same edit sheet, with every relationship", async () => {
    await mount(FAMILY, [ELI]);
    await act(async () => (document.querySelector('[aria-label="Edit Eli Okafor"]') as HTMLElement).click());
    await act(async () => field("relationship").click());
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual([
      "Primary", "Spouse", "Child", "Parent", "Sibling", "Other",
    ]);
  });

  it("gives everyone else no action, no help text and no word about their own profile", async () => {
    await mount(FAMILY, [ELI], {}, { ...ME, relationship: "sibling" } as Profile);
    expect(card("Others in your household").textContent).toContain("Eli Okafor");
    expect(labels()).toEqual([]);
    expect(document.body.textContent).not.toContain(HELP);
    expect(document.body.textContent).not.toContain("They edit their own profile");
    expect(document.body.textContent).not.toContain("No one without an account yet.");
  });

  it("has no help text when nobody is marked No account", async () => {
    await mount(FAMILY, [], {}, ME, [NIA]);
    expect(document.body.textContent).not.toContain(HELP);
  });
});

describe("the relationship on a person's row", () => {
  const rowOf = (name: string) =>
    [...document.querySelectorAll("p")].find((p) => p.textContent === name)!.nextElementSibling!.textContent;
  const child = (first_name: string, gender: Profile["gender"], has_login = true) =>
    ({ id: first_name, first_name, last_name: "Okafor", relationship: "child", gender, has_login }) as Profile & HasLogin;

  it.each([
    ["male", "Son · You"],
    ["female", "Daughter · You"],
    [null, "Child · You"],
  ] as const)("reads the viewer's own row by their gender: %s gives %s", async (gender, label) => {
    await mount(FAMILY, [], {}, { ...ME, relationship: "child", gender } as Profile);
    expect(rowOf("Ada Okafor")).toBe(label);
  });

  it("keeps Spouse on the viewer's own row, whatever their gender", async () => {
    await mount(FAMILY, [], {}, { ...ME, relationship: "spouse", gender: "female" } as Profile);
    expect(rowOf("Ada Okafor")).toBe("Spouse · You");
  });

  it("names a child who has a profile by gender, with or without an account, and keeps a listed child as Child", async () => {
    await mount(
      FAMILY,
      [child("Owen", "male"), child("Ivy", "female"), child("Robin", null), child("Eli", "male", false), child("Zoe", "female", false)],
      {},
      ME,
      [
        { id: "l1", first_name: "Nia", last_name: "Okafor", relationship: "child" } as FamilyMember,
        { id: "l2", first_name: "Lily", last_name: "Okafor", relationship: "child", graduation_year: 2036 } as FamilyMember,
      ],
    );
    expect(rowOf("Owen Okafor")).toBe("Son");
    expect(rowOf("Ivy Okafor")).toBe("Daughter");
    expect(rowOf("Robin Okafor")).toBe("Child");
    expect(rowOf("Eli Okafor")).toBe("Son");
    expect(rowOf("Zoe Okafor")).toBe("Daughter");
    expect(rowOf("Nia Okafor")).toBe("Child");
    expect(rowOf("Lily Okafor")).toBe("Child · 3rd grade");
  });
});
