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

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(lastRotation: LastRotationPrefill | null = null, existing: ExistingSignUp | null = null) {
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
