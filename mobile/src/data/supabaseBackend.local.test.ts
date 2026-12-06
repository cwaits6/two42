// Reads the seeded data on a local Supabase stack through the same backend the
// app uses. Runs only through its own config, never in the default suite:
//   LOCAL_SUPABASE_URL=http://127.0.0.1:54321 LOCAL_SUPABASE_KEY=<publishable key> \
//   EXPO_PUBLIC_API_URL=<web dev server on the same stack> npx jest -c jest.local.config.js
// Prayer is read through the web app, which holds the prayer key.
import { createClient } from "@supabase/supabase-js";

import { createSupabaseBackend } from "./supabaseBackend";

const url = process.env.LOCAL_SUPABASE_URL;
const key = process.env.LOCAL_SUPABASE_KEY;
if (!url || !key) throw new Error("Set LOCAL_SUPABASE_URL and LOCAL_SUPABASE_KEY to the local stack.");

describe("Supabase backend against the seeded local stack", () => {
  const memory = new Map<string, string>();
  const client = createClient(url, key, {
    auth: {
      storage: {
        getItem: async (k: string) => memory.get(k) ?? null,
        setItem: async (k: string, v: string) => void memory.set(k, v),
        removeItem: async (k: string) => void memory.delete(k),
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const backend = createSupabaseBackend(client);

  beforeAll(async () => {
    const { error } = await backend.auth.signInWithPassword({
      email: "henry.mockingham@example.test",
      password: "password123",
    });
    expect(error).toBeNull();
  });

  afterAll(async () => {
    await client.auth.signOut();
  });

  async function scope() {
    const viewer = (await backend.viewer())!;
    const groups = await backend.memberships(viewer);
    return { viewer, groups, groupA: groups.find((g) => g.name === "Group A")!.groupId };
  }

  it("reads the member and their groups", async () => {
    const { viewer, groups } = await scope();
    expect(viewer).toMatchObject({ role: "member", firstName: "Henry", timeZone: "America/New_York" });
    expect(groups.map((g) => g.name).sort()).toEqual(["Group A", "Group B"]);
  });

  it("reads announcements", async () => {
    const { viewer, groupA } = await scope();
    const announcements = await backend.announcements(viewer, groupA);
    expect(announcements.map((a) => a.title)).toContain("Potluck sign-up is open");
    expect(await backend.announcement(viewer, groupA, announcements[0].id)).toMatchObject({ id: announcements[0].id });
  });

  it("reads upcoming dates and one event with its replies", async () => {
    const { viewer, groupA } = await scope();
    const events = await backend.upcomingEvents(viewer, groupA);
    const weekly = events.find((e) => e.title === "Weekly Group Meeting")!;
    expect(weekly).toBeDefined();
    const next = (await backend.event(viewer, groupA, weekly.id, null))!;
    expect(next.groupName).toBe("Group A");
    expect(next.event.start_time).toBe(weekly.start_time);
    const later = events.filter((e) => e.id === weekly.id)[1];
    expect((await backend.event(viewer, groupA, weekly.id, later.start_time))!.event.start_time).toBe(later.start_time);
  });

  it("reads the prayer wall", async () => {
    const { viewer, groupA } = await scope();
    const prayer = await backend.prayerWall(viewer, groupA);
    expect(prayer.map((p) => p.body)).toContain("Grateful that the new job came through after a long search.");
  });

  it("reads the group's people and households", async () => {
    const { viewer, groupA } = await scope();
    const people = await backend.people(viewer, groupA);
    expect(people.map((p) => `${p.first_name} ${p.last_name}`)).toEqual(
      expect.arrayContaining(["Henry Mockingham", "Ava Sampleton", "Mia Fakeworth"]),
    );
    const households = await backend.households(viewer, groupA);
    expect(households.map((h) => h.family_name)).toEqual(expect.arrayContaining(["Mockingham", "Sampleton"]));
    expect(households.map((h) => h.family_name)).not.toContain("Stubbins");
  });

  it("reads the directory with rosters and settings, and the groups the member may see", async () => {
    const { viewer, groups } = await scope();
    const directory = await backend.directory(viewer, groups.map((g) => g.groupId));
    const names = directory.people.map((p) => `${p.first_name} ${p.last_name}`);
    expect(names).toContain("Zoe Dummyfield");
    expect(names).not.toContain("Amelia Demoski");
    expect(Object.keys(directory.rosters).sort()).toEqual(groups.map((g) => g.groupId).sort());
    expect(directory.households.find((h) => h.family_name === "Mockingham")).toMatchObject({
      anniversary_month: 10,
      anniversary_day: 3,
    });
    expect(directory.orgVisible).toBe(false);
    const listed = await backend.directoryGroups(viewer);
    expect(listed.find((g) => g.name === "Group C")).toMatchObject({ viewer_role: null });
  });

  it("reads the member's own profile, address and household", async () => {
    const { viewer } = await scope();
    const own = (await backend.ownProfile(viewer))!;
    expect(own.email).toBe("henry.mockingham@example.test");
    const household = (await backend.ownHousehold(viewer, own.profile))!;
    expect(household.family_name).toBe("Mockingham");
    expect(household.canEdit).toBe(true);
    expect(household.people.map((p) => p.first_name)).toEqual(expect.arrayContaining(["Chloe", "Jack"]));
  });

  it("reads Serving: the group's teams, a team's page and Home's cards", async () => {
    const { viewer, groups } = await scope();
    const group = groups.find((g) => g.name === "Group A")!;
    expect(typeof (await backend.servingOffered(viewer, group))).toBe("boolean");
    const index = await backend.servingTeams(viewer, group);
    expect(index.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(index.teams.map((t) => t.name)).toContain("Serving Team");
    const team = index.teams.find((t) => t.name === "Serving Team")!;
    // A team taking no sign-ups is closed to a member; either answer means every query was accepted.
    const page = await backend.servingTeam(viewer, group, team.id);
    if (page) expect(page.team.id).toBe(team.id);
    expect(Array.isArray(await backend.servingHome(viewer, group))).toBe(true);
  });

  it("reads the Supper club: the setting, the page and Home's card", async () => {
    const { viewer, groups, groupA } = await scope();
    const group = groups.find((g) => g.name === "Group A")!;
    expect(typeof (await backend.supperClubEnabled(viewer, groupA))).toBe("boolean");
    const club = await backend.supperClub(viewer, group);
    expect(typeof club.canManage).toBe("boolean");
    const next = await backend.nextSupper(viewer, groupA);
    if (next) expect(typeof next.startsAt).toBe("string");
  });

  it("marks and unmarks praying on a request", async () => {
    const { viewer, groupA } = await scope();
    const request = (await backend.prayerWall(viewer, groupA))[0];
    const was = request.i_am_praying;
    expect(await backend.setPraying(viewer, request, !was)).toEqual({ ok: true });
    expect((await backend.prayerWall(viewer, groupA)).find((r) => r.id === request.id)!.i_am_praying).toBe(!was);
    expect(await backend.setPraying(viewer, request, was)).toEqual({ ok: true });
  });
});
