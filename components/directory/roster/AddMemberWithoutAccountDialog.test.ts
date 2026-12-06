// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddMemberWithoutAccountDialog } from "./AddMemberWithoutAccountDialog";
import type { WithoutAccountDraft, WithoutAccountErrors } from "./MemberWithoutAccountFields";

type OnAdd = (draft: WithoutAccountDraft, options: { invite: boolean }) => Promise<WithoutAccountErrors | null>;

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

async function render(onAdd: OnAdd) {
  await act(async () => {
    root.render(
      createElement(AddMemberWithoutAccountDialog, {
        open: true,
        onOpenChange: () => {},
        groupName: "Young Families",
        onAdd,
      }),
    );
  });
}

const input = (label: string) => {
  const id = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.htmlFor;
  return document.getElementById(id ?? "") as HTMLInputElement | null;
};

async function type(label: string, value: string) {
  const el = input(label)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function add() {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Add member")!;
  await act(async () => button.click());
}

describe("AddMemberWithoutAccountDialog", () => {
  it("shows Invite them to two42 only while an email is entered, ticked to start", async () => {
    await render(vi.fn<OnAdd>());
    expect(input("Invite them to two42")).toBeNull();
    await type("Email", "ruth@example.test");
    expect(input("Invite them to two42")?.checked).toBe(true);
    await type("Email", "  ");
    expect(input("Invite them to two42")).toBeNull();
  });

  it("asks for the invite when the box is ticked", async () => {
    const onAdd = vi.fn<OnAdd>().mockResolvedValue(null);
    await render(onAdd);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await type("Email", "ruth@example.test");
    await add();
    expect(onAdd).toHaveBeenCalledWith(
      { firstName: "Ruth", lastName: "Rowe", email: "ruth@example.test", phone: "" },
      { invite: true },
    );
  });

  it("does not ask for it when the box is unticked or there is no email", async () => {
    const onAdd = vi.fn<OnAdd>().mockResolvedValue(null);
    await render(onAdd);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await type("Email", "ruth@example.test");
    await act(async () => input("Invite them to two42")!.click());
    await add();
    expect(onAdd.mock.calls[0][1]).toEqual({ invite: false });

    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    await add();
    expect(onAdd.mock.calls[1][1]).toEqual({ invite: false });
  });
});
