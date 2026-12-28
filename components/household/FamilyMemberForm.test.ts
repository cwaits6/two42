// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import type { FamilyMember, FamilyUnit } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const invites = vi.hoisted(() => ({
  rows: [] as { id: string }[],
  error: null as { code: string } | null,
  reads: 0,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        limit: async () => {
          invites.reads++;
          return { data: invites.error ? null : invites.rows, error: invites.error };
        },
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: async () => "", uploadImage: async () => "" }));

// Each option a plain button: the Base UI popup isn't what these tests are about.
vi.mock("@/components/ui/select", async () => {
  const { createElement: h, Fragment } = await import("react");
  return {
    Select: ({
      items,
      onValueChange,
    }: {
      items: { value: string; label: string }[];
      onValueChange: (value: string) => void;
    }) =>
      h(
        Fragment,
        null,
        items.map((item) =>
          h("button", { key: item.value, type: "button", onClick: () => onValueChange(item.value) }, item.label),
        ),
      ),
    SelectContent: ({ children }: { children: ReactNode }) => children,
    SelectItem: ({ children }: { children: ReactNode }) => children,
    SelectTrigger: ({ children }: { children: ReactNode }) => children,
    SelectValue: () => null,
  };
});

const { FamilyMemberForm } = await import("./FamilyMemberForm");

const FAMILY = { id: "f1", family_name: "Mockingham" } as FamilyUnit;
const ADULT = {
  id: "m1",
  family_id: "f1",
  first_name: "Liam",
  last_name: "Mockingham",
  preferred_name: null,
  relationship: "spouse",
  birth_month: 8,
  birth_day: 12,
  birth_year: 1989,
  is_class_member: false,
  avatar_url: null,
  claimed_profile_id: null,
} as FamilyMember;

let root: Root;
const onSaved = vi.fn();
const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

async function mount(member: FamilyMember, family: FamilyUnit = FAMILY) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(FamilyMemberForm, { member, family, today: "2026-11-26", onSaved }));
  });
}

async function click(name: string) {
  const found = [...document.querySelectorAll("button")].findLast((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`No button named ${name}`);
  await act(async () => found.click());
}

const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? null;
const savedBody = () => JSON.parse((fetchMock.mock.calls as unknown as [string, RequestInit][])[0][1].body as string);

beforeEach(() => {
  invites.rows = [];
  invites.error = null;
  invites.reads = 0;
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("an adult a church admin invited, listed as Child", () => {
  const INVITED = { ...ADULT, relationship: "child", listed_as_adult: true, graduation_year: 2036 } as FamilyMember;

  it("has a listed adult's fields: a birth year, and no grade", async () => {
    await mount(INVITED);
    expect(document.getElementById("birth_year")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Moves up on its own each August.");
    await click("Save changes");
    expect(savedBody()).toMatchObject({ relationship: "child", birth_year: 1989, graduation_year: null });
  });

  it("is changed from Other to Child without a question, and keeps the birth year", async () => {
    invites.rows = [{ id: "i1" }];
    await mount({ ...INVITED, relationship: "other" });
    await click("Child");
    await click("Save changes");
    expect(dialogText()).toBeNull();
    expect(invites.reads).toBe(0);
    expect(savedBody()).toMatchObject({ relationship: "child", birth_year: 1989 });
  });
});

describe("relabelling someone to Child", () => {
  it("names the year, and saves nothing until confirmed", async () => {
    await mount(ADULT);
    await click("Child");
    await click("Save changes");

    expect(dialogText()).toContain("Change Liam to Child?");
    expect(dialogText()).toContain("Saving deletes Liam's birth year. This can't be undone.");
    expect(fetchMock).not.toHaveBeenCalled();

    await click("Change to Child");
    expect(savedBody()).toMatchObject({ relationship: "child", birth_year: null });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("names an open invite and what happens to its link", async () => {
    invites.rows = [{ id: "i1" }];
    await mount({ ...ADULT, birth_year: null });
    await click("Child");
    await click("Save changes");

    expect(dialogText()).toContain(
      "Saving deletes Liam's open invite. The invite link stops working. This can't be undone.",
    );
  });

  it("names both when both go", async () => {
    invites.rows = [{ id: "i1" }];
    await mount(ADULT);
    await click("Child");
    await click("Save changes");

    expect(dialogText()).toContain("Saving deletes Liam's birth year and open invite.");
  });

  it("changes nothing on cancel, and asks again on the next save", async () => {
    await mount(ADULT);
    await click("Child");
    await click("Save changes");
    await click("Cancel");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    await click("Spouse");
    await click("Save changes");
    expect(savedBody()).toMatchObject({ relationship: "spouse", birth_year: 1989 });
  });

  it("leaves the dialog open when the save fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await mount(ADULT);
    await click("Child");
    await click("Save changes");
    await click("Change to Child");

    expect(toast.error).toHaveBeenCalledWith("Couldn't save Liam. Try again.");
    expect(dialogText()).toContain("Change Liam to Child?");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("says the household changed when the person has since set up their own account", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 409 }));
    await mount({ ...ADULT, birth_year: null });
    await click("Child");
    await click("Save changes");

    expect(toast.error).toHaveBeenCalledWith("Your household changed. Go back and open it again.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("saves directly when there's no year and no open invite", async () => {
    await mount({ ...ADULT, birth_year: null });
    await click("Child");
    await click("Save changes");

    expect(dialogText()).toBeNull();
    expect(savedBody()).toMatchObject({ relationship: "child" });
  });

  it("doesn't save when the invite can't be read", async () => {
    invites.error = { code: "XX000" };
    await mount({ ...ADULT, birth_year: null });
    await click("Child");
    await click("Save changes");

    expect(toast.error).toHaveBeenCalledWith("Couldn't save Liam. Try again.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["someone staying an adult", ADULT],
    ["someone already a child", { ...ADULT, relationship: "child", birth_year: null }],
    ["a child with an account", { ...ADULT, relationship: "child", claimed_profile_id: "p1" }],
  ] as [string, FamilyMember][])("doesn't ask about %s", async (_label, member) => {
    invites.rows = [{ id: "i1" }];
    await mount(member);
    await click("Save changes");

    expect(dialogText()).toBeNull();
    expect(invites.reads).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the year's validation error", () => {
  it("goes when the year field does", async () => {
    await mount({ ...ADULT, birth_year: null });
    const year = document.getElementById("birth_year") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(year, "1800");
      year.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save changes");
    expect(document.body.textContent).toContain("Enter a year from 1900");

    await click("Child");
    expect(document.getElementById("birth_year")).toBeNull();
    expect(document.body.textContent).not.toContain("Enter a year from 1900");
  });

  it("takes the month and day errors the year caused with it", async () => {
    await mount({ ...ADULT, birth_month: 2, birth_day: 29, birth_year: 2023 });
    await click("Save changes");
    expect(document.body.textContent).toContain("Enter a day from 1 to 28.");
    await click("Child");
    expect(document.body.textContent).not.toContain("Enter a day from");
    await act(async () => root.unmount());

    await mount({ ...ADULT, birth_month: null, birth_day: null, birth_year: 1980 });
    await click("Save changes");
    expect(document.body.textContent).toContain("Choose the month of the birthday.");
    await click("Child");
    expect(document.body.textContent).not.toContain("Choose the month of the birthday.");
    expect(document.body.textContent).not.toContain("Enter the day of the birthday.");
  });

  it("keeps a day error the year didn't cause", async () => {
    await mount({ ...ADULT, birth_month: 2, birth_day: 31, birth_year: 2023 });
    await click("Save changes");
    await click("Child");
    expect(document.body.textContent).toContain("Enter a day from 1 to 29.");
  });
});

describe("clearing a birthday", () => {
  it("takes the day and year with the month, and saves no date", async () => {
    await mount(ADULT);
    await click("No date");

    expect((document.getElementById("birth_day") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("birth_year") as HTMLInputElement).value).toBe("");

    await click("Save changes");
    expect(savedBody()).toMatchObject({ birth_month: null, birth_day: null, birth_year: null });
  });

  it("takes a date's message away with the date", async () => {
    await mount({ ...ADULT, birth_day: null });
    await click("Save changes");
    expect(document.body.textContent).toContain("Enter the day of the birthday.");

    await click("No date");
    expect(document.getElementById("birth_day")!.hasAttribute("aria-invalid")).toBe(false);
    expect(document.body.textContent).not.toContain("Enter the day of the birthday.");
  });
});

describe("name checks", () => {
  it("refuses an over-long preferred name on its field and saves nothing", async () => {
    await mount({ ...ADULT, preferred_name: "x".repeat(101) });
    await click("Save changes");

    const field = document.getElementById("preferred_name")!;
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).toContain("Use 100 characters or fewer.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an over-long household surname on the surname choice and saves nothing", async () => {
    const surname = "Mock".repeat(26);
    await mount({ ...ADULT, last_name: surname }, { ...FAMILY, family_name: surname });
    await click("Save changes");

    const choice = document.getElementById("different_last_name")!;
    expect(choice.getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).toContain("Use 100 characters or fewer.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a child's grade", () => {
  const CHILD = { ...ADULT, first_name: "Lily", relationship: "child", birth_year: null, graduation_year: 2036 } as FamilyMember;

  it("starts on the saved grade and saves the year a new one implies", async () => {
    await mount(CHILD);
    await click("5th grade");
    await click("Save changes");
    expect(savedBody()).toMatchObject({ relationship: "child", graduation_year: 2034 });
  });

  it("clears the grade with No grade", async () => {
    await mount(CHILD);
    await click("No grade");
    await click("Save changes");
    expect(savedBody()).toMatchObject({ graduation_year: null });
  });

  it("keeps a stored year no grade option shows when the grade is left alone", async () => {
    await mount({ ...CHILD, graduation_year: 2026 });
    await click("Save changes");
    expect(savedBody()).toMatchObject({ relationship: "child", graduation_year: 2026 });
  });

  it("offers no grade for anyone but a child, and clears one on relabelling", async () => {
    await mount({ ...ADULT, graduation_year: 2036 });
    expect(document.body.textContent).not.toContain("Kindergarten");
    await click("Save changes");
    expect(savedBody()).toMatchObject({ relationship: "spouse", graduation_year: null });
  });
});

describe("FamilyMemberForm required fields", () => {
  it("opens with the legend, above the photo, and announces each starred field", async () => {
    await mount(ADULT);
    expectRequiredConvention();
  });
});
