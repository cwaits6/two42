import type { HouseholdPayload } from "@/data/churchHouseholdsBackend";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const ADMIN = "admin@local.dev";
const MEMBER = "henry.mockingham@example.test";
const SAMPLETON = "f0000000-0000-0000-0000-000000000001";
const LILY = "d0000000-0000-0000-0000-000000000003";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

const payload = (family_name: string): HouseholdPayload => ({
  family_name,
  address_line1: "1 Demo Road",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62701",
  phone_home: null,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
});

describe("demo church admin households", () => {
  it("lists every household with its members, for a church admin only", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const households = await backend.adminHouseholds(viewer);
    const sampleton = households.find((h) => h.id === SAMPLETON)!;
    expect(sampleton.members.length).toBeGreaterThan(0);
    expect(households.map((h) => h.family_name)).toEqual([...households.map((h) => h.family_name)].sort());
    const detail = await backend.adminHousehold(viewer, SAMPLETON);
    expect(detail?.people.map((p) => p.first_name)).toContain("Lily");

    const member = await signIn(MEMBER);
    expect(await member.backend.adminHouseholds(member.viewer)).toEqual([]);
    expect(await member.backend.adminHousehold(member.viewer, SAMPLETON)).toBeNull();
  });

  it("adds, saves and deletes a household, and the Members household choice follows", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const added = await backend.saveAdminHousehold(viewer, null, payload("Newcombe"));
    expect(added.ok).toBe(true);
    const id = added.ok ? added.id : "";
    expect((await backend.churchHouseholds(viewer)).map((h) => h.family_name)).toContain("Newcombe");
    expect(await backend.saveAdminHousehold(viewer, id, payload("Newcomb"))).toEqual({ ok: true, id });
    expect((await backend.adminHousehold(viewer, id))?.household.family_name).toBe("Newcomb");
    expect(await backend.deleteAdminHousehold(viewer, id)).toEqual({ ok: true });
    expect(await backend.adminHousehold(viewer, id)).toBeNull();
    expect(await backend.deleteAdminHousehold(viewer, id)).toEqual({ ok: false, message: "Couldn't delete the household. Try again." });
  });

  it("leaves a deleted household's members without one and deletes the people listed in it", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const before = (await backend.adminHousehold(viewer, SAMPLETON))!;
    expect(await backend.deleteAdminHousehold(viewer, SAMPLETON)).toEqual({ ok: true });
    for (const m of before.household.members) {
      expect((await backend.churchMember(viewer, m.id))?.profile.family_id).toBeNull();
    }
    expect(await backend.removeListedPerson({ id: LILY, first_name: "Lily" })).toEqual(
      expect.objectContaining({ ok: false, changed: true }),
    );
  });

  it("adds, edits and removes someone listed without an account", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const person = { first_name: "Ruth", last_name: "Sampleton", relationship: "child" as const, birth_month: 3, birth_day: 14, birth_year: null };
    expect(await backend.addListedPerson(SAMPLETON, person)).toEqual({ ok: true });
    const ruth = (await backend.adminHousehold(viewer, SAMPLETON))!.people.find((p) => p.first_name === "Ruth")!;
    expect(await backend.saveListedPerson(ruth.id, { ...person, relationship: "other" })).toEqual({ ok: true });
    expect((await backend.adminHousehold(viewer, SAMPLETON))!.people.find((p) => p.id === ruth.id)?.relationship).toBe("other");
    expect(await backend.addListedPerson(SAMPLETON, { ...person, first_name: " " })).toEqual({
      ok: false,
      message: "Enter a first name.",
      field: "first_name",
    });
    expect(await backend.removeListedPerson({ id: ruth.id, first_name: "Ruth" })).toEqual({ ok: true });
    expect((await backend.adminHousehold(viewer, SAMPLETON))!.people.some((p) => p.id === ruth.id)).toBe(false);
  });
});
