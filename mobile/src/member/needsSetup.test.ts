import type { Viewer } from "@/data/types";

import { needsSetup } from "./needsSetup";

const viewer = (role: Viewer["role"], setupCompleted: boolean): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role,
  setupCompleted,
  firstName: null,
  preferredName: null,
  lastName: null,
  suffix: null,
  timeZone: "America/Chicago",
  churchName: null,
});

it("sends an approved member or church admin to setup until it is finished", () => {
  expect(needsSetup(viewer("member", false))).toBe(true);
  expect(needsSetup(viewer("admin", false))).toBe(true);
  expect(needsSetup(viewer("member", true))).toBe(false);
});

it("leaves a person waiting for approval, and an account with no profile, where they are", () => {
  expect(needsSetup(viewer("pending", false))).toBe(false);
  expect(needsSetup(null)).toBe(false);
});
