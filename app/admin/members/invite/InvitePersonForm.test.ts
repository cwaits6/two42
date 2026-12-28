// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import { InvitePersonForm } from "./InvitePersonForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUSEHOLD = "6f1c2b9e-3a4d-4c5e-8f60-718293a4b5c6";
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sent: true }), { status: 200 }));
let root: Root;

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
async function choose(id: string, label: string) {
  await act(async () => field(id).click());
  const list = document.getElementById(field(id).getAttribute("aria-controls") ?? "") ?? document;
  const option = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === label);
  if (!option) throw new Error(`No option ${label}`);
  await act(async () => option.click());
}
async function type(id: string, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field(id), value);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () => act(async () => document.querySelector("form")!.requestSubmit());
const sent = () => JSON.parse((fetchMock.mock.calls as unknown as [string, RequestInit][])[0][1].body as string);

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(InvitePersonForm, { households: [{ value: HOUSEHOLD, label: "The Okafor Family" }] })),
  );
  await type("invite-email", "ana@example.test");
  await type("invite-first-name", "Ana");
  await type("invite-last-name", "Okafor");
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Relationship on Invite member", () => {
  it("shows only with a household, with nothing chosen and no Primary", async () => {
    expect(field("invite-relationship")).toBeNull();
    await choose("invite-household", "The Okafor Family");
    expect(field("invite-relationship").textContent).toContain("Choose a relationship");
    expect(document.body.textContent).toContain(
      "Choose Child for someone who lives with their parents, whatever their age.",
    );
    expectRequiredConvention();
    await act(async () => field("invite-relationship").click());
    const list = document.getElementById(field("invite-relationship").getAttribute("aria-controls")!)!;
    expect([...list.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual([
      "Child",
      "Spouse",
      "Parent",
      "Sibling",
      "Other",
    ]);
  });

  it("sends nothing without one, and moves to the field", async () => {
    await choose("invite-household", "The Okafor Family");
    await submit();
    expect(document.getElementById("invite-relationship-error")?.textContent).toBe("Choose their relationship.");
    expect(document.activeElement).toBe(field("invite-relationship"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the choice, then starts over", async () => {
    await choose("invite-household", "The Okafor Family");
    await choose("invite-relationship", "Child");
    await submit();
    expect(sent()).toMatchObject({ householdId: HOUSEHOLD, relationship: "child" });
    expect(document.body.textContent).toContain("Invite sent to ana@example.test.");
    expect(field("invite-relationship")).toBeNull();
  });

  it("forgets the choice when the household is taken off", async () => {
    await choose("invite-household", "The Okafor Family");
    await choose("invite-relationship", "Child");
    await choose("invite-household", "No household");
    expect(field("invite-relationship")).toBeNull();
    await choose("invite-household", "The Okafor Family");
    expect(field("invite-relationship").textContent).toContain("Choose a relationship");
    await choose("invite-household", "No household");
    await submit();
    expect(sent()).toMatchObject({ householdId: null, relationship: null });
  });
});
