import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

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
