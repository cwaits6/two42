// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import type { ExistingSignUp, LastRotationPrefill } from "./SignUpForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const { SignUpForm } = await import("./SignUpForm");

const ADDRESS = { address_line1: "", address_line2: "", city: "", state: "", postal_code: "" };
let root: Root;

let observed: { el: Element; measure: () => void }[] = [];
globalThis.ResizeObserver = class {
  constructor(private callback: () => void) {}
  observe(el: Element) {
    observed.push({ el, measure: this.callback });
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(async () => {
  observed = [];
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(lastRotation: LastRotationPrefill | null = null, existing: ExistingSignUp | null = null, aboutHosting: string | null = null) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(SignUpForm, {
        rotationId: "r1",
        groupId: "g1",
        format: "new_tables",
        meId: "me",
        household: [],
        others: [{ value: "p2", label: "Ben Example" }],
        dates: [],
        existing,
        prefill: ADDRESS,
        lastRotation,
        aboutHosting,
      }),
    ),
  );
  return host.querySelector("form")!;
}

const legend = () => document.querySelector('[data-slot="required-legend"]');

describe("SignUpForm required fields", () => {
  it("shows no legend for just me, not hosting, and one once hosting is ticked", async () => {
    const form = await mount();
    expectRequiredConvention(form);
    expect(legend()).toBeNull();

    const host = [...form.querySelectorAll("label")].find((l) => l.textContent === "I can host")!;
    await act(async () => document.getElementById(host.htmlFor)!.click());
    expect(legend()).not.toBeNull();
    expectRequiredConvention(form);
  });

  it("shows the legend while signing up with someone else in the group", async () => {
    const form = await mount({
      partnerId: "p2",
      canHost: false,
      seats: null,
      kidsWelcome: false,
      accessNotes: "",
      pets: "",
      address: null,
      foodNotes: "",
    });
    expect(legend()).not.toBeNull();
    expectRequiredConvention(form);
  });

  it("shows no legend when editing a sign-up with someone else in the group, not hosting", async () => {
    const last: LastRotationPrefill = {
      partnerId: "p2",
      canHost: false,
      seats: null,
      kidsWelcome: false,
      accessNotes: "",
      pets: "",
      address: null,
      foodNotes: "",
    };
    const form = await mount(last, {
      partyId: "party1",
      partnerName: "Ben Example",
      canHost: false,
      seats: null,
      preferredDateId: null,
      kidsWelcome: false,
      accessNotes: "",
      pets: "",
      address: null,
      foodNotes: "",
      unavailable: [],
    });
    expect(form.textContent).toContain("You and Ben Example");
    expect(legend()).toBeNull();
    expectRequiredConvention(form);
  });
});

describe("About hosting in the sign-up form", () => {
  const TEXT = "The host makes the main dish.\n\nA simple meal is fine.";
  const LAST: LastRotationPrefill = {
    partnerId: null,
    canHost: false,
    seats: null,
    kidsWelcome: false,
    accessNotes: "",
    pets: "",
    address: null,
    foodNotes: "",
  };
  const EXISTING: ExistingSignUp = { ...LAST, partyId: "party1", partnerName: null, preferredDateId: null, unavailable: [] };
  const heading = () => [...document.querySelectorAll("h2")].find((h) => h.textContent === "About hosting");
  const body = () => heading()!.parentElement!.querySelector("p")!;
  const more = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Read more");
  /** jsdom lays nothing out, so the text's full and shown heights are given. */
  const heights = (full: number, shown: number) => {
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(full);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(shown);
  };

  it.each([
    ["a new sign-up", null, null],
    ["Sign up again", LAST, null],
    ["changing a sign-up", null, EXISTING],
  ])("shows immediately above I can host for %s, its paragraphs kept", async (_, last, existing) => {
    const form = await mount(last, existing, TEXT);
    expect(body().textContent).toBe(TEXT);
    expect(body().className).toContain("whitespace-pre-wrap");
    const host = [...form.querySelectorAll("label")].find((l) => l.textContent === "I can host")!;
    expect(heading()!.parentElement!.nextElementSibling).toBe(host.parentElement);
  });

  it.each([null, "", " \n "])("shows nothing for %j", async (text) => {
    const form = await mount(null, null, text);
    expect(heading()).toBeUndefined();
    expect(more()).toBeUndefined();
    expect(form.textContent).not.toContain("About hosting");
  });

  it("offers no Read more when four lines hold it all", async () => {
    heights(112, 112);
    await mount(null, null, TEXT);
    expect(body().className).toContain("line-clamp-4");
    expect(more()).toBeUndefined();
  });

  it("opens a longer text for good, without sending the form", async () => {
    heights(280, 112);
    const form = await mount(null, null, TEXT);
    const sent = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", sent);
    expect(more()!.type).toBe("button");
    await act(async () => more()!.click());
    expect(body().className).not.toContain("line-clamp-4");
    expect(document.activeElement).toBe(body());
    expect(more()).toBeUndefined();
    expect(form.textContent).not.toMatch(/read less|show less/i);
    expect(sent).not.toHaveBeenCalled();
  });

  it("offers Read more once a narrower window makes the text longer", async () => {
    heights(112, 112);
    await mount(null, null, TEXT);
    heights(196, 112);
    await act(async () => observed.filter(({ el }) => el === body()).forEach(({ measure }) => measure()));
    expect(more()).toBeDefined();
  });

  it("offers Read more once a font that loads late makes the text longer", async () => {
    let loaded = () => {};
    const ready = new Promise<void>((resolve) => (loaded = resolve));
    Object.defineProperty(document, "fonts", { configurable: true, value: { ready } });
    heights(112, 112);
    await mount(null, null, TEXT);
    heights(196, 112);
    expect(more()).toBeUndefined();
    await act(async () => loaded());
    expect(more()).toBeDefined();
  });
});
