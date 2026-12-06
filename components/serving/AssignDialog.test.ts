// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/components/directory/roster/MemberWithoutAccountFields";
import { AssignDialog } from "./AssignDialog";

type OnAdd = (draft: WithoutAccountDraft, invite: boolean) => Promise<WithoutAccountErrors | null>;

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

const TEAM = [{ id: "p-henry", name: "Henry Mockingham", hasLogin: true }];

async function render(onAdd?: OnAdd, members = TEAM) {
  await act(async () => {
    root.render(
      createElement(AssignDialog, {
        dateLabel: "Sun, Nov 8",
        teamName: "Welcome desk",
        members,
        busy: false,
        onSave: () => {},
        onClose: () => {},
        addNew: onAdd ? { groupName: "Young Families", onAdd } : undefined,
      }),
    );
  });
}

const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const input = (label: string) => {
  const id = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.htmlFor;
  return document.getElementById(id ?? "") as HTMLInputElement | null;
};

async function click(el: Element) {
  await act(async () => (el as HTMLElement).click());
}

async function type(label: string, value: string) {
  const el = input(label)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AssignDialog Add someone new", () => {
  it("is not offered to someone who may not add group members", async () => {
    await render();
    expect(button("Add someone new")).toBeUndefined();
  });

  it("is offered beside the team's members, and on a team with no one on it", async () => {
    await render(vi.fn<OnAdd>());
    expect(button("Add someone new")).toBeDefined();
    await render(vi.fn<OnAdd>(), []);
    expect(button("Add someone new")).toBeDefined();
  });

  it("shows Invite them to two42 only while an email is entered, ticked to start", async () => {
    await render(vi.fn<OnAdd>());
    await click(button("Add someone new")!);
    expect(input("First name")).not.toBeNull();
    expect(input("Invite them to two42")).toBeNull();

    await type("Email", "ruth@example.test");
    expect(input("Invite them to two42")?.checked).toBe(true);

    await type("Email", "");
    expect(input("Invite them to two42")).toBeNull();
  });

  it("checks the names before saving", async () => {
    const onAdd = vi.fn<OnAdd>();
    await render(onAdd);
    await click(button("Add someone new")!);
    await click(button("Save")!);
    expect(onAdd).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter a first name.");
  });

  it("saves the draft with the invite choice", async () => {
    const onAdd = vi.fn<OnAdd>().mockResolvedValue(null);
    await render(onAdd);
    await click(button("Add someone new")!);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await type("Email", "ruth@example.test");
    await click(input("Invite them to two42")!);
    await click(button("Save")!);
    expect(onAdd).toHaveBeenCalledWith(
      { firstName: "Ruth", lastName: "Rowe", email: "ruth@example.test", phone: "" },
      false,
    );
  });

  it("never asks for an invite without an email", async () => {
    const onAdd = vi.fn<OnAdd>().mockResolvedValue(null);
    await render(onAdd);
    await click(button("Add someone new")!);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await click(button("Save")!);
    expect(onAdd.mock.calls[0][1]).toBe(false);
  });

  it("shows a refused add beside the fields", async () => {
    const onAdd = vi.fn<OnAdd>().mockResolvedValue({ firstName: "Forbidden" });
    await render(onAdd);
    await click(button("Add someone new")!);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await click(button("Save")!);
    expect(document.body.textContent).toContain("Forbidden");
  });

  it("goes back to the team's members", async () => {
    await render(vi.fn<OnAdd>());
    await click(button("Add someone new")!);
    await click(button("Back")!);
    expect(document.querySelector('[role="radiogroup"]')).not.toBeNull();
  });
});
