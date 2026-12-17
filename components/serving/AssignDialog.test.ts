// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/components/directory/roster/MemberWithoutAccountFields";
import { AssignDialog, type AssignableMember } from "./AssignDialog";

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

const person = (id: string, name: string, over: Partial<AssignableMember> = {}): AssignableMember => ({
  id,
  name,
  hasLogin: true,
  firstName: name.split(" ")[0],
  nameKeys: [name.toLowerCase()],
  ...over,
});

const HENRY = person("p-henry", "Henry Mockingham", {
  spouse: { id: "p-chloe", firstName: "Chloe", coupleName: "Henry & Chloe Mockingham" },
});
const CHLOE = person("p-chloe", "Chloe Mockingham", {
  spouse: { id: "p-henry", firstName: "Henry", coupleName: "Chloe & Henry Mockingham" },
});
const NORA = person("p-nora", "Nora Nolan", { hasLogin: false });
const ISAAC = person("p-isaac", "Isaac Seedly", { nameKeys: ["isaac seedly", "ike seedly"] });
const TEAM = [person("p-henry", "Henry Mockingham")];
const COUPLE_TEAM = [CHLOE, HENRY, NORA];

type Props = Partial<Parameters<typeof AssignDialog>[0]>;

async function render(onAdd?: OnAdd, members: AssignableMember[] = TEAM, props: Props = {}) {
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
        ...props,
      }),
    );
  });
}

const radios = () => [...document.querySelectorAll('[role="radiogroup"] label')].map((l) => l.textContent);
const radio = (id: string) => document.querySelector(`input[value="${id}"]`) as HTMLInputElement | null;
const pressed = () =>
  [...document.querySelectorAll('[data-slot="segmented"] button')]
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent);

const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const input = (label: string) => {
  const id = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.htmlFor;
  return (document.getElementById(id ?? "") ??
    document.querySelector(`input[aria-label="${label}"]`)) as HTMLInputElement | null;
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

describe("AssignDialog couples", () => {
  it("asks nothing about someone with no spouse on the team", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { onSave });
    await click(radio("p-nora")!);
    expect(document.querySelector('[data-slot="segmented"]')).toBeNull();
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-nora"], undefined);
  });

  it("offers both, the person and their spouse, with both chosen first", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { onSave });
    await click(radio("p-henry")!);
    expect([...document.querySelectorAll('[data-slot="segmented"] button')].map((b) => b.textContent)).toEqual([
      "Henry & Chloe Mockingham",
      "Just Henry",
      "Just Chloe",
    ]);
    expect(pressed()).toEqual(["Henry & Chloe Mockingham"]);
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-henry", "p-chloe"], undefined);
  });

  it("saves one of the two when asked", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { onSave });
    await click(radio("p-henry")!);
    await click(button("Just Chloe")!);
    await click(button("Save")!);
    await click(button("Just Henry")!);
    await click(button("Save")!);
    expect(onSave.mock.calls).toEqual([
      [["p-chloe"], undefined],
      [["p-henry"], undefined],
    ]);
  });

  it("opens a couple's date with the couple chosen, and saves only a change", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { onSave, currentIds: ["p-henry", "p-chloe"] });
    expect(radio("p-henry")!.checked).toBe(true);
    expect(pressed()).toEqual(["Henry & Chloe Mockingham"]);
    expect(button("Save")!.disabled).toBe(true);

    await click(button("Just Henry")!);
    expect(button("Save")!.disabled).toBe(false);
    await click(radio("p-nora")!);
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-nora"], undefined);
  });

  it("opens one spouse's date with that person alone, and can add the other", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { onSave, currentIds: ["p-chloe"] });
    expect(pressed()).toEqual(["Just Chloe"]);
    expect(button("Save")!.disabled).toBe(true);
    await click(button("Chloe & Henry Mockingham")!);
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-chloe", "p-henry"], undefined);
  });
});

describe("AssignDialog and the rest of the group", () => {
  const OTHERS = { others: [ISAAC], groupName: "Young Families" };

  it("lists only the team until asked for the group", async () => {
    await render(undefined, COUPLE_TEAM, OTHERS);
    expect(radios()).toEqual(["Chloe Mockingham", "Henry Mockingham", "Nora NolanNo account"]);
    expect(document.body.textContent).not.toContain("Isaac Seedly");

    await click(button("Choose from Young Families")!);
    expect(radios()).toEqual(["Chloe Mockingham", "Henry Mockingham", "Nora NolanNo account", "Isaac Seedly"]);
    expect(document.body.textContent).toContain("Not on Welcome desk yet");
    expect(button("Choose from Young Families")).toBeUndefined();
  });

  it("offers no group list to someone given none", async () => {
    await render(undefined, COUPLE_TEAM);
    expect(button("Choose from the group")).toBeUndefined();
  });

  it("says the person joins the team, and hands them back with the save", async () => {
    const onSave = vi.fn();
    await render(undefined, COUPLE_TEAM, { ...OTHERS, onSave });
    await click(button("Choose from Young Families")!);
    expect(document.body.textContent).not.toContain("We add them to Welcome desk");
    await click(radio("p-isaac")!);
    expect(document.body.textContent).toContain("We add them to Welcome desk and put them on this date.");
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-isaac"], ISAAC);
  });

  it("finds team members and the rest of the group with one search", async () => {
    const team = Array.from({ length: 9 }, (_, i) => person(`p-${i}`, i === 0 ? "Isabel Stone" : `Sam Member${i}`));
    await render(undefined, team, OTHERS);
    expect(radios()).toHaveLength(9);
    await type("Search people", "isa");
    expect(radios()).toEqual(["Isabel Stone", "Isaac Seedly"]);
    await type("Search people", "zzz");
    expect(document.body.textContent).toContain("No one matches your search.");
  });

  it("reaches the group from a team with no one on it", async () => {
    await render(undefined, [], OTHERS);
    expect(document.body.textContent).toContain("No one is on this team yet.");
    await click(button("Choose from Young Families")!);
    expect(radios()).toEqual(["Isaac Seedly"]);
  });
});

describe("AssignDialog Add someone new for a name already in the group", () => {
  it("offers the person instead, by first or preferred name in any case", async () => {
    const onSave = vi.fn();
    const onAdd = vi.fn<OnAdd>();
    await render(onAdd, COUPLE_TEAM, { others: [ISAAC], onSave });
    await click(button("Add someone new")!);
    await type("First name", " ike");
    expect(button("Use Isaac Seedly instead")).toBeUndefined();
    await type("Last name", "SEEDLY ");
    expect(document.body.textContent).toContain("Isaac Seedly is already in Young Families.");

    await click(button("Use Isaac Seedly instead")!);
    expect(onAdd).not.toHaveBeenCalled();
    expect(radio("p-isaac")!.checked).toBe(true);
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-isaac"], ISAAC);
  });

  it("offers a team member the same way, with no team to join", async () => {
    const onSave = vi.fn();
    await render(vi.fn<OnAdd>(), COUPLE_TEAM, { onSave });
    await click(button("Add someone new")!);
    await type("First name", "Nora");
    await type("Last name", "Nolan");
    await click(button("Use Nora Nolan instead")!);
    await click(button("Save")!);
    expect(onSave).toHaveBeenCalledWith(["p-nora"], undefined);
  });

  it("says nothing for a name nobody has", async () => {
    await render(vi.fn<OnAdd>(), COUPLE_TEAM, { others: [ISAAC] });
    await click(button("Add someone new")!);
    await type("First name", "Ruth");
    await type("Last name", "Rowe");
    expect(document.body.textContent).not.toContain("is already in");
  });
});
