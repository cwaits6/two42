// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactPerson } from "@/lib/events/gettingThere";
import { draftAfterRead, draftOf, NO_GETTING_THERE_DRAFT, valuesOf, type GettingThereDraft } from "./gettingThereDraft";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));
vi.mock("@/components/states/ErrorState", () => ({
  ErrorState: ({ thing }: { thing: string }) => createElement("p", { role: "alert" }, `Couldn't load ${thing}.`),
}));

const { GettingThereFields } = await import("./GettingThereFields");

const person = (id: string, first: string, last: string): ContactPerson => ({ id, first_name: first, last_name: last, preferred_name: null, suffix: null });
const HOSTS = [person("u2", "Zoe", "Young"), person("u1", "Ruth", "Bell")];

let mounted: { root: Root; container: HTMLElement } | null = null;
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

async function mount(value: GettingThereDraft, choices: ContactPerson[] | null = HOSTS, repeats = false) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  const onChange = vi.fn();
  await act(async () => root.render(createElement(GettingThereFields, { value, onChange, choices, repeats })));
  const options = () => [...container.querySelectorAll("button")];
  return { container, onChange, options };
}

describe("GettingThereFields", () => {
  it("shows the four fields in order, with no help text, placeholder or length limit", async () => {
    const { container } = await mount(NO_GETTING_THERE_DRAFT);
    expect([...container.querySelectorAll("label")].map((l) => l.textContent)).toEqual([
      "Parking",
      "Entrance",
      "Accessibility",
      "Contact on the day",
    ]);
    const areas = [...container.querySelectorAll("textarea")];
    expect(areas.map((a) => a.id)).toEqual(["parking", "entrance", "accessibility"]);
    for (const area of areas) {
      expect(area.placeholder).toBe("");
      expect(area.maxLength).toBe(-1);
      expect(area.getAttribute("aria-describedby")).toBeNull();
    }
    expect(container.querySelector("p")).toBeNull();
  });

  it("offers No contact first, then the hosts by last name", async () => {
    const { options } = await mount(NO_GETTING_THERE_DRAFT);
    expect(options().map((o) => o.textContent)).toEqual(["No contact", "Ruth Bell", "Zoe Young"]);
    expect(options().map((o) => o.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  });

  it("reports a chosen host, and No contact as none", async () => {
    const { options, onChange } = await mount({ ...NO_GETTING_THERE_DRAFT, parking: "Lot B", contactId: "u2" });
    expect(options()[2].getAttribute("aria-pressed")).toBe("true");
    await act(async () => options()[1].click());
    expect(onChange).toHaveBeenLastCalledWith({ parking: "Lot B", entrance: "", accessibility: "", contactId: "u1" });
    await act(async () => options()[0].click());
    expect(onChange).toHaveBeenLastCalledWith({ parking: "Lot B", entrance: "", accessibility: "", contactId: null });
  });

  it("shows a contact who is no longer a host as No contact", async () => {
    const { options } = await mount({ ...NO_GETTING_THERE_DRAFT, contactId: "gone" });
    expect(options().map((o) => o.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  });

  it("says the four are saved for every date on a repeating event only", async () => {
    const one = await mount(NO_GETTING_THERE_DRAFT);
    expect(one.container.textContent).not.toContain("These are saved for every date.");
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const weekly = await mount(NO_GETTING_THERE_DRAFT, HOSTS, true);
    expect(weekly.container.textContent).toContain("These are saved for every date.");
    expect(weekly.container.querySelectorAll("textarea")).toHaveLength(3);
  });

  it("says when the hosts couldn't be read, and offers no choice", async () => {
    const { container, options } = await mount(NO_GETTING_THERE_DRAFT, null);
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("Couldn't load the hosts to choose from.");
    expect(options()).toEqual([]);
    expect(container.querySelectorAll("textarea")).toHaveLength(3);
  });
});

describe("the form's values as columns", () => {
  it("trims the texts and stores a blank as null", () => {
    expect(valuesOf({ parking: " Lot B ", entrance: "", accessibility: " \n", contactId: "u1" }, HOSTS, null)).toEqual({
      parking: "Lot B",
      entrance: null,
      accessibility: null,
      contact_profile_id: "u1",
    });
  });

  it("drops a contact who is no longer a choice, and keeps the stored one when the choices couldn't be read", () => {
    expect(valuesOf({ ...NO_GETTING_THERE_DRAFT, contactId: "gone" }, HOSTS, null).contact_profile_id).toBeNull();
    // Untouched, so it is not cleared by choices that no longer list them.
    expect(valuesOf({ ...NO_GETTING_THERE_DRAFT, contactId: "gone" }, HOSTS, "gone").contact_profile_id).toBe("gone");
    expect(valuesOf({ ...NO_GETTING_THERE_DRAFT, contactId: null }, null, "u9").contact_profile_id).toBe("u9");
  });

  it("starts a form from what is stored", () => {
    expect(draftOf({ parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "u1" })).toEqual({
      parking: "Lot B",
      entrance: "",
      accessibility: "",
      contactId: "u1",
    });
  });

  it("moves an untouched field to a new read and keeps a changed one", () => {
    const was = { parking: "Lot A", entrance: null, accessibility: "Ramp at the side", contact_profile_id: "u1" };
    const now = { parking: "Lot C", entrance: "Front door", accessibility: "Lift at the front", contact_profile_id: null };
    expect(draftAfterRead({ ...draftOf(was), parking: "Lot B" }, was, now)).toEqual({
      parking: "Lot B",
      entrance: "Front door",
      accessibility: "Lift at the front",
      contactId: null,
    });
    expect(draftAfterRead({ ...draftOf(was), contactId: "u2" }, was, now).contactId).toBe("u2");
    expect(draftAfterRead({ ...draftOf(was), accessibility: "Step-free" }, was, now).accessibility).toBe("Step-free");
    expect(draftAfterRead(NO_GETTING_THERE_DRAFT, null, now)).toEqual(draftOf(now));
    expect(draftAfterRead(draftOf(was), was, now, true).contactId).toBe(draftOf(was).contactId);
  });
});
