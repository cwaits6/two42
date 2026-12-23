// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import { EditMemberDialog, type EditMemberChanges } from "./EditMemberDialog";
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
  onSave: (changes: EditMemberChanges) => Promise<null>,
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
