import { readFileSync } from "node:fs";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";
import { DEMO_SETUP_MEMBER } from "./setupMember";

describe("demo household phone owner", () => {
  it("names whose mobile is the household phone once a member picks it", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "ava.sampleton@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const { profile } = (await backend.ownProfile(viewer))!;
    const household = (await backend.ownHousehold(viewer, profile))!;
    expect(household.phoneOwner).toBeNull();

    await backend.saveHousehold(viewer, household.id, { phone_profile_id: viewer.userId });
    expect((await backend.ownHousehold(viewer, profile))!.phoneOwner).toEqual({ label: "Your mobile", phone_mobile: null });

    await backend.saveHousehold(viewer, household.id, { phone_profile_id: null });
    expect((await backend.ownHousehold(viewer, profile))!.phoneOwner).toBeNull();
  });
});

describe("demo first-time setup", () => {
  const signIn = async (email: string) => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };
  const profileOf = (familyId: string) => ({
    first_name: "Riley",
    last_name: "Sampleton",
    preferred_name: null,
    birth_month: 3,
    birth_day: 14,
    birth_year: null,
    phone_mobile: null,
    phone_home: null,
    phone_work: null,
    hide_email: false,
    gender: null,
    family_id: familyId,
    occupation: "Teacher",
    employer: null,
  });

  it("has one member with setup still to do, and every seeded member past it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    expect(viewer.setupCompleted).toBe(false);
    expect(viewer.role).toBe("member");
    const own = (await backend.ownProfile(viewer))!;
    expect(own.profile.family_id).toBeNull();
    expect(own.email).toBe(DEMO_SETUP_MEMBER.email);
    expect((await backend.auth.getUser()).data.user?.email).toBe(DEMO_SETUP_MEMBER.email);
    expect(await backend.ownHousehold(viewer, own.profile)).toBeNull();
    expect((await signIn("henry.mockingham@example.test")).viewer.setupCompleted).toBe(true);
  });

  it("finds the household under the member's last name and finishes setup in it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    const search = await backend.findHouseholds(DEMO_SETUP_MEMBER.last_name);
    if (!search.ok) throw new Error("search failed");
    expect(search.matches).toEqual([
      {
        id: "f0000000-0000-0000-0000-000000000001",
        family_name: "Sampleton",
        members: [
          { name: "Ava Sampleton", relationship: "primary" },
          { name: "Noah Sampleton", relationship: "spouse" },
        ],
      },
    ]);
    const finished = await backend.finishSetup(viewer, {
      profile: profileOf(search.matches[0].id),
      removesBirthday: false,
      anniversary: null,
      people: [],
    });
    expect(finished).toEqual({ ok: true, birthdayKept: false });
    const after = (await backend.viewer())!;
    expect(after.setupCompleted).toBe(true);
    const own = (await backend.ownProfile(after))!;
    expect(own.profile).toMatchObject({ family_id: search.matches[0].id, birth_month: 3, occupation: "Teacher" });
    expect((await backend.ownHousehold(after, own.profile))?.family_name).toBe("Sampleton");
    expect((await backend.memberships(after)).map((group) => group.name)).toEqual(["Group A"]);
  });

  it("shows the anniversary setup stored on the household", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    const householdId = "f0000000-0000-0000-0000-000000000001";
    await backend.finishSetup(viewer, {
      profile: profileOf(householdId),
      removesBirthday: false,
      anniversary: { anniversary_month: 6, anniversary_day: 14, anniversary_year: null },
      people: [],
    });
    const after = (await backend.viewer())!;
    const directory = await backend.directory(after, [DEMO_SETUP_MEMBER.groups[0].id]);
    expect(directory.households.find((h) => h.id === householdId)).toMatchObject({
      anniversary_month: 6,
      anniversary_day: 14,
      anniversary_year: null,
    });
  });

  it("finds nothing under a last name no household has, and adds a household with the member in it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    expect(await backend.findHouseholds("Nobody")).toEqual({ ok: true, matches: [] });
    const added = await backend.addOwnHousehold("Nobody Family");
    if (!added.ok) throw new Error("add failed");
    const own = (await backend.ownProfile(viewer))!;
    expect(own.profile.family_id).toBe(added.id);
    expect(await backend.ownHousehold(viewer, own.profile)).toMatchObject({ family_name: "Nobody Family", people: [] });
    // Not finished until Finish setup: leaving here comes back to setup.
    expect((await backend.viewer())!.setupCompleted).toBe(false);
  });

  it("holds the account the setup flow signs in with", () => {
    const flow = readFileSync(new URL("../../.maestro/setup.yaml", `file://${__filename}`), "utf8");
    const [email, password] = [...flow.matchAll(/inputText: "([^"]*)"/g)].map(([, text]) => text);
    expect(email).toBe(DEMO_SETUP_MEMBER.email);
    expect(password).toBe(SEED_PASSWORD);
  });
});
