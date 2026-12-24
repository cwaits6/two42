import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { createDemoGroupSettingsStore } from "./groupSettings";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((g) => g.id);
const LEADER = "zoe.dummyfield@example.test";
const MEMBER = "henry.mockingham@example.test";
const HENRY = "a0000000-0000-0000-0000-000000000111";
// The profile the demo gives Silas Mockford when his request to join Group B is approved; he has no email.
const SILAS = "9b000000-0000-0000-0001-000000000003";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo group settings", () => {
  it("saves Details and reads them back", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const before = await backend.groupDetails(viewer, GROUP_B);
    expect(before).toMatchObject({ name: "Group B", description: "Meets Tuesday evenings.", fields: { supperClub: false } });
    await expect(
      backend.saveGroupDetails(viewer, GROUP_B, { group: { name: "Group B", description: "Tuesdays at 7" }, settings: { supper_club_enabled: true } }),
    ).resolves.toEqual({ ok: true });
    expect(await backend.groupDetails(viewer, GROUP_B)).toMatchObject({ description: "Tuesdays at 7", fields: { supperClub: true } });
  });

  it("shows an edited or cleared hosting text on the Supper club page", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const group = { groupId: GROUP_B, name: "Group B", isLeader: true, permissions: [], color: "" };
    const shown = async () => (await backend.supperClub(viewer, group)).aboutHosting;
    const seeded = await shown();
    expect(seeded).toContain("A simple meal is fine.");
    expect((await backend.groupDetails(viewer, GROUP_B)).fields.aboutHosting).toBe(seeded);
    await backend.saveGroupDetails(viewer, GROUP_B, { settings: { supper_about_hosting: "One" } });
    expect(await shown()).toBe("One");
    await backend.saveGroupDetails(viewer, GROUP_B, { settings: { supper_about_hosting: null } });
    expect(await shown()).toBe("");
  });

  it("starts every group with its chat on, and saves the switch", async () => {
    const { backend, viewer } = await signIn(LEADER);
    expect((await backend.groupDetails(viewer, GROUP_B)).fields.chat).toBe(true);
    await expect(backend.saveGroupDetails(viewer, GROUP_B, { settings: { chat_enabled: false } })).resolves.toEqual({ ok: true });
    expect((await backend.groupDetails(viewer, GROUP_B)).fields.chat).toBe(false);
  });

  it("titles the group's chat and its teams' chats with the group's saved name", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await expect(backend.saveGroupDetails(viewer, GROUP_B, { group: { name: "Tuesday Group", description: null } })).resolves.toEqual({ ok: true });
    const titles = (await backend.conversations(viewer)).filter((r) => r.kind === "group" || r.kind === "team").map((r) => r.title);
    expect(titles).toContain("Tuesday Group");
    expect(titles.some((t) => t === "Group B" || t.endsWith(" · Group B"))).toBe(false);
  });

  it("answers whether a group's chat is on for the demo's Messages", async () => {
    const store = createDemoGroupSettingsStore({
      me: () => "p1",
      group: (groupId) => (groupId === GROUP_B ? { name: "Group B", description: null } : undefined),
      roster: () => [{ profileId: "p1", leader: true }],
      named: () => ({ first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null }),
      hasLogin: () => true,
      teams: () => [],
      changed: () => {},
      granted: () => {},
      grants: {},
    });
    expect(store.groupChatOn(GROUP_B)).toBe(true);
    await store.backend.saveGroupDetails({} as Viewer, GROUP_B, { settings: { chat_enabled: false } });
    expect(store.groupChatOn(GROUP_B)).toBe(false);
    await store.backend.saveGroupDetails({} as Viewer, GROUP_B, { settings: { chat_enabled: true } });
    expect(store.groupChatOn(GROUP_B)).toBe(true);
  });

  it("refuses a member's writes as the policies do", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    expect((await backend.saveGroupDetails(viewer, GROUP_B, { settings: { supper_club_enabled: true } })).ok).toBe(false);
    expect((await backend.setGroupPrivate(viewer, GROUP_B, true)).ok).toBe(false);
    expect((await backend.savePermissions(viewer, GROUP_B, HENRY, [], new Set(["teams"]))).ok).toBe(false);
  });

  it("saves privacy and how people join", async () => {
    const { backend, viewer } = await signIn(LEADER);
    expect(await backend.groupPrivacy(viewer, GROUP_B)).toEqual({ isPrivate: false, policy: "approval", discoveryOn: true });
    await backend.setGroupPrivate(viewer, GROUP_B, true);
    await backend.setJoinPolicy(viewer, GROUP_B, "open");
    expect(await backend.groupPrivacy(viewer, GROUP_B)).toEqual({ isPrivate: true, policy: "open", discoveryOn: true });
  });

  it("lists the group's members who aren't leaders, and saves their permissions", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const people = await backend.groupPermissions(viewer, GROUP_B);
    expect(people.find((p) => p.name === "Zoe Dummyfield")).toBeUndefined();
    expect(people.find((p) => p.id === HENRY)?.permissions).toEqual(["announcements"]);
    const caleb = people.find((p) => p.name === "Caleb Dummyfield")!;
    await expect(backend.savePermissions(viewer, GROUP_B, caleb.id, [], new Set(["calendar", "announcements"]))).resolves.toEqual({ ok: true });
    expect((await backend.groupPermissions(viewer, GROUP_B)).find((p) => p.id === caleb.id)?.permissions).toEqual(["calendar", "announcements"]);
  });

  it("lists an approved member without an email as having a login, and saves their permissions", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const silas = (await backend.joinRequests(viewer, GROUP_B)).requests.find((r) => r.first_name === "Silas")!;
    expect(await backend.reviewJoinRequest(silas.id, true)).toEqual({ ok: true });
    expect((await backend.groupPermissions(viewer, GROUP_B)).some((p) => p.id === SILAS)).toBe(true);
    await expect(backend.savePermissions(viewer, GROUP_B, SILAS, [], new Set(["calendar"]))).resolves.toEqual({ ok: true });
    expect((await backend.groupPermissions(viewer, GROUP_B)).find((p) => p.id === SILAS)?.permissions).toEqual(["calendar"]);
  });

  it("changes only the permissions that differ from what the save started from", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await backend.savePermissions(viewer, GROUP_B, HENRY, ["announcements"], new Set(["announcements", "calendar"]));
    await backend.savePermissions(viewer, GROUP_B, HENRY, ["announcements"], new Set(["giving"]));
    expect((await backend.groupPermissions(viewer, GROUP_B)).find((p) => p.id === HENRY)?.permissions).toEqual(["calendar", "giving"]);
  });

  it("turns the prayer team on and off with one of the group's teams", async () => {
    const { backend, viewer } = await signIn("admin@local.dev");
    const { teams, currentId } = await backend.prayerTeamSetting(viewer, GROUP_A);
    expect(currentId).toBeNull();
    expect(teams.map((t) => t.name)).toEqual(["Serving Team", "Welcome Team"]);
    await backend.setPrayerTeam(viewer, GROUP_A, teams[1].id);
    expect((await backend.prayerTeamSetting(viewer, GROUP_A)).currentId).toBe(teams[1].id);
    await backend.setPrayerTeam(viewer, GROUP_A, null);
    expect((await backend.prayerTeamSetting(viewer, GROUP_A)).currentId).toBeNull();
  });
});
