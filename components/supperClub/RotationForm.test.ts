// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import { NEW_ROTATION, type RotationValues } from "@/lib/supperClub/rotationValues";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const { RotationForm } = await import("./RotationForm");

let root: Root;

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(initial: RotationValues) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(RotationForm, { groupId: "g1", zone: "America/Chicago", initial, takenTitles: [] })),
  );
  return host.querySelector("form")!;
}

const starred = (form: HTMLFormElement) =>
  [...form.querySelectorAll('label [data-slot="required-mark"]')].map((m) => m.closest("label")!.htmlFor);

describe("RotationForm required fields", () => {
  it("announces every starred field as required with a length in months and a weekly repeat", async () => {
    const form = await mount(NEW_ROTATION);
    expect(starred(form)).toEqual(expect.arrayContaining(["rotation-lengthMonths", "rotation-repeatWeeks"]));
    expectRequiredConvention(form);
  });

  it("announces every starred field as required with an end date and a monthly repeat", async () => {
    const form = await mount({ ...NEW_ROTATION, lengthMode: "end", repeatKind: "monthly_weekday" });
    expect(starred(form)).toContain("rotation-endsOn");
    expect(starred(form)).not.toContain("rotation-repeatWeeks");
    expectRequiredConvention(form);
  });
});
