// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import { EditMemberDialog, type EditMemberChanges, type EditMemberErrors } from "./EditMemberDialog";
import type { WithoutAccountDraft } from "./MemberWithoutAccountFields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

beforeEach(() => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const NORA: WithoutAccountDraft = { firstName: "Nora", lastName: "Nolan", email: "", phone: "" };

async function render(
  onSave: (changes: EditMemberChanges) => Promise<EditMemberErrors | null>,
  withoutAccount?: WithoutAccountDraft,
  onOpenChange: (open: boolean) => void = () => {},
  extra: Record<string, unknown> = {},
) {
  await act(async () => {
    root.render(
      createElement(EditMemberDialog, {
        open: true,
        onOpenChange,
        personName: "Nora Nolan",
        role: "member",
        labels: [],
        appliedLabelIds: new Set<string>(),
        groupName: "Young Families",
        orgName: "Hillside",
        isSelf: false,
        canChangeRole: true,
        withoutAccount,
        onSave,
        ...extra,
      }),
    );
  });
}

const field = (label: string) =>
  [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.htmlFor;
const input = (label: string) => document.getElementById(field(label) ?? "") as HTMLInputElement | null;

async function type(label: string, value: string) {
  const el = input(label)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function save() {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
  await act(async () => button.click());
}

describe("EditMemberDialog", () => {
  it("offers the role and no contact fields for a member with an account", async () => {
    await render(vi.fn().mockResolvedValue(null));
    expect(field("Role")).toBeDefined();
    expect(input("First name")).toBeNull();
    expectRequiredConvention();
  });

  it("offers name, email and phone and no role for a member without an account", async () => {
    await render(vi.fn().mockResolvedValue(null), NORA);
    expect(field("Role")).toBeUndefined();
    expect(input("First name")?.value).toBe("Nora");
    expect(input("Last name")?.value).toBe("Nolan");
    expect(input("Email")).not.toBeNull();
    expect(input("Phone")).not.toBeNull();
    expectRequiredConvention();
  });

  it("shows the name alone for a member who hides their details, and saves the email and phone as they were", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    await render(onSave, NORA, undefined, { detailsHidden: true });
    expect(input("First name")?.value).toBe("Nora");
    expect(input("Email")).toBeNull();
    expect(input("Phone")).toBeNull();
    expect(document.body.textContent).toContain("The name shows everywhere in Hillside. Labels are for Young Families only.");
    await type("First name", "Norah");
    await save();
    expect(onSave.mock.calls[0][0].details).toEqual({ ...NORA, firstName: "Norah" });
  });

  it("sends the details only when one changed", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    await render(onSave, NORA);
    await save();
    expect(onSave.mock.calls[0][0].details).toBeUndefined();

    await type("Email", "nora@example.test");
    await save();
    expect(onSave.mock.calls[1][0].details).toEqual({ ...NORA, email: "nora@example.test" });
  });

  it("compares a retry with the details the last save wrote", async () => {
    // A save that wrote the details and then failed on a label resolves with
    // no refusal and leaves the dialog open.
    const onSave = vi.fn().mockResolvedValue(null);
    await render(onSave, NORA);
    await type("Email", "nora@example.test");
    await save();
    await type("Email", "");
    await save();
    expect(onSave.mock.calls[1][0].details).toEqual(NORA);
  });

  it("keeps the details baseline when the details were refused", async () => {
    const onSave = vi.fn().mockResolvedValueOnce({ email: "Taken." }).mockResolvedValue(null);
    await render(onSave, NORA);
    await type("Email", "taken@example.test");
    await save();
    await type("Email", "");
    await save();
    expect(onSave.mock.calls[1][0].details).toBeUndefined();
  });

  describe("Member since", () => {
    const TODAY = "2026-12-25";
    const since = (
      value: { year: number; month: number; day: number | null } | null,
      status: string | null = null,
      load: "loading" | "ready" | "failed" = "ready",
    ) => ({
      memberSince: { value, status, today: TODAY, load },
    });

    it("is left out unless the caller passes it, as for anyone who does not lead the group", async () => {
      await render(vi.fn().mockResolvedValue(null));
      expect(document.body.textContent).not.toContain("Member since");
      expect(input("Year")).toBeNull();
    });

    it("shows the three parts, the saved date and the help text for a leader", async () => {
      await render(vi.fn().mockResolvedValue(null), undefined, undefined, since({ year: 2015, month: 9, day: null }, "Set by Zoe Sampleton"));
      expect(document.querySelector("legend")?.textContent).toBe("Member since");
      expect(field("Month")).toBeDefined();
      expect(input("Day (optional)")?.value).toBe("");
      expect(input("Year")?.value).toBe("2015");
      expect(document.body.textContent).toContain("When they started coming to Young Families, even if that was before two42.");
      expect(document.body.textContent).toContain("Set by Zoe Sampleton");
    });

    it("shows Cleared by with no date above it", async () => {
      await render(vi.fn().mockResolvedValue(null), undefined, undefined, since(null, "Cleared by Zoe Sampleton"));
      expect(input("Year")?.value).toBe("");
      expect(input("Day (optional)")?.value).toBe("");
      expect(document.body.textContent).toContain("Cleared by Zoe Sampleton");
    });

    it("shows that two42 filled the date in", async () => {
      await render(vi.fn().mockResolvedValue(null), undefined, undefined, since({ year: 2026, month: 12, day: 20 }, "Filled in when they joined"));
      expect(input("Day (optional)")?.value).toBe("20");
      expect(document.body.textContent).toContain("Filled in when they joined");
    });

    it("shows no line when there is none, as when nobody set a date or the name cannot be seen", async () => {
      await render(vi.fn().mockResolvedValue(null), undefined, undefined, since({ year: 2015, month: 9, day: null }));
      expect(document.body.textContent).not.toMatch(/Set by|Cleared by|Filled in/);
    });

    it("sends the date only when it changed", async () => {
      const onSave = vi.fn().mockResolvedValue(null);
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      await save();
      expect(onSave.mock.calls[0][0].memberSince).toBeUndefined();

      await type("Day (optional)", "12");
      await save();
      expect(onSave.mock.calls[1][0].memberSince).toEqual({ year: 2015, month: 9, day: 12 });

      // The baseline is now what that save wrote.
      await save();
      expect(onSave.mock.calls[2][0].memberSince).toBeUndefined();
    });

    it.each([
      ["Year", "", "Choose a month and enter a year."],
      ["Day (optional)", "31", "Enter a day that is in that month."],
      ["Year", "2027", "Enter a date that isn't in the future."],
    ])("shows the error for %s %j and does not save", async (label, value, message) => {
      const onSave = vi.fn().mockResolvedValue(null);
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      await type(label, value);
      await save();
      expect(onSave).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain(message);
      expect(document.activeElement).toBe(input(label));
    });

    it("shows a refusal from the save on its field and keeps the baseline", async () => {
      const onSave = vi
        .fn()
        .mockResolvedValueOnce({ memberSince: { year: "Enter a date that isn't in the future." } })
        .mockResolvedValue(null);
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      await type("Year", "2016");
      await save();
      expect(document.body.textContent).toContain("Enter a date that isn't in the future.");
      expect(document.activeElement).toBe(input("Year"));
      await save();
      expect(onSave.mock.calls[1][0].memberSince).toEqual({ year: 2016, month: 9, day: null });
    });

    it("keeps the date as a change still to save when the save failed for no field", async () => {
      const onSave = vi.fn().mockResolvedValueOnce({ memberSinceUnsaved: true }).mockResolvedValue(null);
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      await type("Year", "2014");
      await save();
      await save();
      expect(onSave.mock.calls[1][0].memberSince).toEqual({ year: 2014, month: 9, day: null });
    });

    it("keeps Invite waiting after a failed date save, and counts the details as saved", async () => {
      const onSave = vi.fn().mockResolvedValueOnce({ memberSinceUnsaved: true }).mockResolvedValue(null);
      await render(onSave, NORA, undefined, { ...since({ year: 2015, month: 9, day: null }), onInvite: () => {} });
      await type("Email", "nora@example.test");
      await type("Year", "2014");
      await save();
      const invite = [...document.querySelectorAll("button")].find((b) => b.textContent === "Invite to two42")!;
      expect(invite.disabled).toBe(true);
      await save();
      expect(onSave.mock.calls[1][0].details).toBeUndefined();
      expect(onSave.mock.calls[1][0].memberSince).toEqual({ year: 2014, month: 9, day: null });
    });

    it("shows no fields while the date is being read, then the date once it has been", async () => {
      const onSave = vi.fn().mockResolvedValue(null);
      await render(onSave, undefined, undefined, since(null, null, "loading"));
      expect(document.querySelector("legend")?.textContent).toBe("Member since");
      expect(input("Year")).toBeNull();
      expect(document.body.textContent).not.toContain("No date");
      await save();
      expect(onSave.mock.calls[0][0].memberSince).toBeUndefined();

      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }, "Set by Zoe Sampleton"));
      expect(input("Year")?.value).toBe("2015");
      await save();
      expect(onSave.mock.calls[1][0].memberSince).toBeUndefined();
    });

    it("keeps what was typed when the dates are read again", async () => {
      const onSave = vi.fn().mockResolvedValue(null);
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      await type("Year", "2014");
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }, null, "loading"));
      expect(input("Year")?.value).toBe("2014");
      await render(onSave, undefined, undefined, since({ year: 2015, month: 9, day: null }));
      expect(input("Year")?.value).toBe("2014");
    });

    it("says the date could not be read, shows no fields, and a save leaves the date alone", async () => {
      const onSave = vi.fn().mockResolvedValue(null);
      await render(onSave, undefined, undefined, since(null, null, "failed"));
      expect(input("Year")).toBeNull();
      expect(document.querySelector('[role="alert"]')?.textContent).toBe("Couldn't load Member since. Close this and try again.");
      await save();
      expect(onSave.mock.calls[0][0].memberSince).toBeUndefined();
    });
  });

  it("cannot be closed while a save is running", async () => {
    let finish: (value: null) => void = () => {};
    const onSave = vi.fn(() => new Promise<null>((resolve) => (finish = resolve)));
    const onOpenChange = vi.fn();
    await render(onSave, NORA, onOpenChange);
    await type("Email", "nora@example.test");
    await save();
    const close = [...document.querySelectorAll("button")].find((b) => b.textContent === "Close")!;
    await act(async () => close.click());
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => finish(null));
    await act(async () => close.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not save a blank last name or an email that is not an address", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    await render(onSave, NORA);
    await type("Last name", " ");
    await type("Email", "nora");
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter a last name.");
    expect(document.body.textContent).toContain("Enter a valid email address.");
  });

  it("shows a refusal beside its field", async () => {
    const onSave = vi.fn().mockResolvedValue({ email: "Someone in this church already uses that email." });
    await render(onSave, NORA);
    await type("Email", "taken@example.test");
    await save();
    expect(document.body.textContent).toContain("Someone in this church already uses that email.");
  });

  const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);

  it("opens the invite with the details as saved, and waits while a change is unsaved", async () => {
    const onInvite = vi.fn();
    await render(vi.fn().mockResolvedValue(null), NORA, () => {}, { onInvite });
    await type("Email", "nora@example.test");
    expect(button("Invite to two42")?.disabled).toBe(true);
    expect(document.body.textContent).toContain("Save your changes first.");

    await save();
    expect(button("Invite to two42")?.disabled).toBe(false);
    await act(async () => button("Invite to two42")!.click());
    expect(onInvite).toHaveBeenCalledWith({ ...NORA, email: "nora@example.test" });
  });

  it("shows why in place of Invite to two42 and Link to account when the viewer may not use them", async () => {
    await render(vi.fn().mockResolvedValue(null), NORA, () => {}, {
      accountActionsBlocked: "Only a church admin can do this for someone in more than one group.",
    });
    expect(document.body.textContent).toContain("Only a church admin can do this for someone in more than one group.");
    expect(button("Invite to two42")).toBeUndefined();
    expect(button("Link to account")).toBeUndefined();
  });
});
