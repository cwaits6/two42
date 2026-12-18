// @vitest-environment jsdom
// The server decides who can save a household. The Household tab must show
// Save to exactly those people, so the route and the component are run here
// over the same profiles.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FamilyUnit, Profile } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const caller = { relationship: null as string | null };

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), uploadImage: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from: (table: string) =>
      table === "profiles"
        ? {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { role: "member", family_id: "f1", setup_completed: true, relationship: caller.relationship },
                }),
              }),
            }),
          }
        : {
            update: () => ({
              eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: "f1" }, error: null }) }) }),
            }),
          },
  }),
}));

const { PATCH } = await import("@/app/api/household/route");
const { HouseholdClient } = await import("./HouseholdClient");
const { canChangeHousehold } = await import("@/lib/household");

const FAMILY = { id: "f1", family_name: "Okafor" } as FamilyUnit;

let root: Root;

async function serverAllowsSave(relationship: string | null) {
  caller.relationship = relationship;
  const res = await PATCH(
    new Request("http://localhost/api/household", {
      method: "PATCH",
      body: JSON.stringify({ family_name: "Okafor", household_id: "f1" }),
    }),
  );
  return res.status === 200;
}

async function pageShowsSave(relationship: string | null) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(HouseholdClient, {
        currentProfile: { id: "me", first_name: "Ada", last_name: "Okafor", relationship } as Profile,
        family: FAMILY,
        initialFamilyMembers: [],
        householdProfiles: [],
        today: "2026-11-26",
        onEditSelf: () => {},
      }),
    );
  });
  const hasForm = document.querySelector("form") !== null;
  const hasSave = [...document.querySelectorAll("button")].some((b) => b.textContent === "Save household");
  expect(hasForm).toBe(hasSave);
  return hasSave;
}

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

describe("who can save a household", () => {
  it.each([
    ["primary", true],
    ["spouse", true],
    ["child", false],
    ["parent", false],
    ["sibling", false],
    ["other", false],
    [null, false],
  ])("the route and the Household tab agree for %s", async (relationship, expected) => {
    const server = await serverAllowsSave(relationship);
    const page = await pageShowsSave(relationship);

    expect(server).toBe(expected);
    expect(page).toBe(server);
    expect(canChangeHousehold({ relationship })).toBe(server);
  });
});
