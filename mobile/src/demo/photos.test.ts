import { Image, Platform } from "react-native";

import { createDemoBackend } from "./backend";
import { DEMO_ADMIN_ID, demoPickedPhoto } from "./photos";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

jest.mock("expo-constants", () => ({ expoConfig: { android: { package: "app.two42.mobile" } } }));

const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((g) => g.id);

// The test runner has no bundle to resolve a picture in.
beforeEach(() => {
  jest.spyOn(Image, "resolveAssetSource").mockReturnValue({ uri: "file:///person.png", width: 96, height: 96, scale: 1 });
});

async function signedIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo photos", () => {
  it("give the member a photo for the header that resolves to a bundled picture", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(viewer.avatarUrl).toBeTruthy();
    const links = await backend.photoLinks([viewer.avatarUrl!]);
    expect([...links.values()].every((uri) => typeof uri === "string" && uri.length > 0)).toBe(true);
    expect(links.size).toBe(1);
  });

  it("give some people in a list photos and leave others their initials", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const people = await backend.people(viewer, GROUP_A);
    const stored = people.map((p) => p.avatar_url).filter((value): value is string => !!value);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.length).toBeLessThan(people.length);
    expect((await backend.photoLinks(stored)).size).toBe(stored.length);
  });

  it("follow the member's own change of photo", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    await backend.removeOwnPhoto(viewer);
    expect((await backend.viewer())!.avatarUrl).toBeNull();
  });

  it("drop a removed photo from a prayer request the member already posted", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    await backend.addPrayerRequest(GROUP_A, "For a steady week.", false);
    const mine = async () => (await backend.prayerWall(viewer, GROUP_A)).find((row) => row.mine)!;
    expect((await mine()).avatar_url).toBeTruthy();
    await backend.removeOwnPhoto(viewer);
    expect((await mine()).avatar_url).toBeNull();
  });

  it("give one household a photo that resolves to a bundled picture and leave the rest without", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const households = await backend.households(viewer, GROUP_A);
    const stored = households.map((h) => h.photo_url).filter((value): value is string => !!value);
    expect(households.length).toBeGreaterThan(1);
    expect(stored).toHaveLength(1);
    expect(households.find((h) => h.photo_url)!.family_name).toBe("Mockingham");
    expect((await backend.photoLinks(stored)).size).toBe(1);
  });

  it("follow a church admin's change of a household's photo, in the directory too", async () => {
    const { backend, viewer } = await signedIn("admin@local.dev");
    const [without] = (await backend.adminHouseholds(viewer)).filter((h) => !h.photo_url);
    const photoOf = async () => (await backend.adminHousehold(viewer, without.id))!.household.photo_url;
    const saved = await backend.uploadHouseholdPhoto(without.id, new ArrayBuffer(1));
    expect(saved).toEqual({ ok: true, stored: await photoOf() });
    expect((await backend.photoLinks([(await photoOf())!])).size).toBe(1);
    await backend.removeHouseholdPhoto(without.id);
    expect(await photoOf()).toBeNull();
  });

  it("sign nothing for a value that is no demo photo", async () => {
    const { backend } = await signedIn("henry.mockingham@example.test");
    expect((await backend.photoLinks(["https://elsewhere.invalid/x.jpg"])).size).toBe(0);
  });
});

describe("demo roles", () => {
  it("sign in a member who leads nothing and is no church admin", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(viewer.role).toBe("member");
    expect((await backend.memberships(viewer)).some((g) => g.isLeader)).toBe(false);
    expect(await backend.waitingJoinRequests(viewer, GROUP_A)).toBe(0);
  });

  it("sign in a leader with requests waiting on their group", async () => {
    const { backend, viewer } = await signedIn("zoe.dummyfield@example.test");
    expect(viewer.role).toBe("member");
    expect(await backend.memberships(viewer)).toEqual([expect.objectContaining({ groupId: GROUP_B, isLeader: true })]);
    expect(await backend.waitingJoinRequests(viewer, GROUP_B)).toBe(2);
  });

  it("sign in the seed's church admin, who leads Group A and has no household", async () => {
    const { backend, viewer } = await signedIn("admin@local.dev");
    expect(viewer).toMatchObject({ userId: DEMO_ADMIN_ID, role: "admin", firstName: "Local", lastName: "Admin" });
    expect((await backend.memberships(viewer)).map((g) => [g.groupId, g.isLeader])).toEqual([
      [GROUP_A, true],
      [GROUP_B, false],
    ]);
    const own = (await backend.ownProfile(viewer))!;
    expect(own.email).toBe("admin@local.dev");
    expect(await backend.ownHousehold(viewer, own.profile)).toBeNull();
    // Counted only where they lead.
    expect(await backend.waitingJoinRequests(viewer, GROUP_A)).toBe(1);
    expect(await backend.waitingJoinRequests(viewer, GROUP_B)).toBe(0);
  });
});

it("gives a picked photo an address that image tools can open on Android, where a release build names only a resource", () => {
  const resolve = jest.mocked(Image.resolveAssetSource);
  const os = jest.replaceProperty(Platform, "OS", "android");
  resolve.mockReturnValue({ uri: "assets_demo_photo1", width: 1200, height: 900, scale: 1 });
  expect(demoPickedPhoto()).toBe("android.resource://app.two42.mobile/drawable/assets_demo_photo1");
  resolve.mockReturnValue({ uri: "http://localhost:8081/photo-1.jpg", width: 1200, height: 900, scale: 1 });
  expect(demoPickedPhoto()).toBe("http://localhost:8081/photo-1.jpg");
  os.restore();
  expect(demoPickedPhoto()).toBe("http://localhost:8081/photo-1.jpg");
});
