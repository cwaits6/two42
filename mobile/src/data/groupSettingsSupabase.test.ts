import { ReadError } from "./backend";
import {
  createSupabaseGroupSettings,
  permissionPeople,
  readGroupDetails,
  readGroupPermissions,
  readGroupPrivacy,
  readPrayerTeamSetting,
  saveGroupDetails,
  savePermissions,
  saveTeamPermissions,
  setGroupPrivate,
  setJoinPolicy,
  setPrayerTeam,
} from "./groupSettingsSupabase";
import { failed, has, ok, pagingClient, recordingClient, type Result, type Statement } from "./recordingClient";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;

beforeEach(() => jest.clearAllMocks());

describe("readGroupDetails", () => {
  it("reads the group, its calendar's color and its settings, each scoped to the church", async () => {
    const { client, statements } = recordingClient((s) => {
      if (s.table === "groups") return ok({ name: "Group A", description: "Thursdays" });
      if (s.table === "event_calendars") return ok({ id: "c1", name: "Group A", color: "#336699" });
      return ok({
        calendar_meeting_details: false,
        calendar_event_notes: true,
        calendar_event_location: true,
        event_reminders_enabled: false,
        event_reminder_default_days: 7,
        supper_club_enabled: true,
        supper_about_hosting: "A simple meal is fine.",
        chat_enabled: false,
      });
    });
    await expect(readGroupDetails(client, viewer, "g1")).resolves.toEqual({
      name: "Group A",
      description: "Thursdays",
      fields: {
        color: "#336699",
        calendar: { calendar_meeting_details: false, calendar_event_notes: true, calendar_event_location: true },
        reminders: { enabled: false, defaultDays: 7 },
        supperClub: true,
        aboutHosting: "A simple meal is fine.",
        chat: false,
      },
    });
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
    const columns = statements.find((s) => s.table === "group_settings")?.columns;
    expect(columns).toContain("chat_enabled");
    expect(columns).toContain("supper_about_hosting");
  });

  it("reads a group with no settings row or calendar as the web's defaults", async () => {
    const { client } = recordingClient((s) => (s.table === "groups" ? ok({ name: "Group A", description: null }) : ok(null)));
    const read = await readGroupDetails(client, viewer, "g1");
    expect(read.fields).toEqual({
      color: "#B85C38",
      calendar: { calendar_meeting_details: true, calendar_event_notes: true, calendar_event_location: true },
      reminders: { enabled: true, defaultDays: 1 },
      supperClub: false,
      aboutHosting: "",
      chat: true,
    });
  });

  it.each(["groups", "event_calendars", "group_settings"])("fails rather than guess when %s can't be read", async (table) => {
    const { client } = recordingClient((s) => (s.table === table ? failed() : ok(s.table === "groups" ? { name: "A", description: null } : null)));
    await expect(readGroupDetails(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saveGroupDetails", () => {
  /** Answers each write with one row, and the calendar read with the group's calendar. */
  const landed = (s: Statement): Result =>
    s.table === "event_calendars" && s.op === "select" ? ok({ id: "c1" }) : ok([{ id: "x" }]);

  it("sends only what changed, in the web's order, the color on the group's calendar", async () => {
    const { client, statements } = recordingClient(landed);
    await expect(
      saveGroupDetails(client, viewer, "g1", {
        group: { name: "Group A", description: null },
        color: "#336699",
        settings: { supper_club_enabled: true },
      }),
    ).resolves.toEqual({ ok: true });

    expect(statements.map((s) => [s.table, s.op])).toEqual([
      ["groups", "update"],
      ["event_calendars", "select"],
      ["event_calendars", "update"],
      ["group_settings", "upsert"],
    ]);
    expect(statements[0]).toMatchObject({ values: { name: "Group A", description: null }, columns: "id" });
    expect(has(statements[0], "eq", "id", "g1") && has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(statements[2]).toMatchObject({ values: { color: "#336699" }, columns: "id" });
    for (const filter of [["eq", "id", "c1"], ["eq", "org_id", "o1"], ["eq", "group_id", "g1"]]) {
      expect(has(statements[2], ...filter)).toBe(true);
    }
    expect(statements[3]).toMatchObject({ columns: "group_id" });
    expect(statements[3].values).toEqual({ group_id: "g1", supper_club_enabled: true, updated_by: "u1", updated_at: expect.any(String) });
  });

  it("writes nothing it wasn't given", async () => {
    const { client, statements } = recordingClient(landed);
    await saveGroupDetails(client, viewer, "g1", { settings: { calendar_event_notes: false } });
    expect(statements.map((s) => s.table)).toEqual(["group_settings"]);
    expect(statements[0].values).toEqual({ group_id: "g1", calendar_event_notes: false, updated_by: "u1", updated_at: expect.any(String) });
  });

  it("writes the hosting text, and null to clear it", async () => {
    const { client, statements } = recordingClient(landed);
    await saveGroupDetails(client, viewer, "g1", { settings: { supper_about_hosting: "One" } });
    await saveGroupDetails(client, viewer, "g1", { settings: { supper_about_hosting: null } });
    expect(statements.map((s) => (s.values as { supper_about_hosting: unknown }).supper_about_hosting)).toEqual(["One", null]);
  });

  it("writes Group chat in the settings upsert with whatever else changed", async () => {
    const { client, statements } = recordingClient(landed);
    await saveGroupDetails(client, viewer, "g1", { settings: { supper_club_enabled: true, chat_enabled: false } });
    expect(statements.map((s) => [s.table, s.op])).toEqual([["group_settings", "upsert"]]);
    expect(statements[0].values).toEqual({
      group_id: "g1",
      supper_club_enabled: true,
      chat_enabled: false,
      updated_by: "u1",
      updated_at: expect.any(String),
    });
  });

  it("gives a group without a calendar one in its name, as the web does, before coloring it", async () => {
    const { client, statements } = recordingClient((s) => {
      if (s.table === "event_calendars" && s.op === "select") return ok(null);
      if (s.table === "groups") return ok({ name: "Group A" });
      if (s.op === "insert") return ok({ id: "c2" });
      return ok([{ id: "c2" }]);
    });
    await expect(saveGroupDetails(client, viewer, "g1", { color: "#336699" })).resolves.toEqual({ ok: true });
    expect(statements[2]).toMatchObject({
      table: "event_calendars",
      op: "insert",
      values: { org_id: "o1", group_id: "g1", name: "Group A", color: "#B85C38" },
    });
    expect(has(statements[3], "eq", "id", "c2")).toBe(true);
  });

  it("adds no second calendar when the calendar read fails", async () => {
    const { client, statements } = recordingClient((s) => (s.table === "event_calendars" ? failed() : ok([{ id: "g1" }])));
    const saved = await saveGroupDetails(client, viewer, "g1", { color: "#336699" });
    expect(saved).toEqual({ ok: false, message: "Couldn't save the group. Try again.", landed: [] });
    expect(statements.filter((s) => s.op === "insert")).toEqual([]);
  });

  it("refuses a color that can't carry legible text, before writing it", async () => {
    const { client, statements } = recordingClient(landed);
    expect((await saveGroupDetails(client, viewer, "g1", { color: "#888888" })).ok).toBe(false);
    expect(statements).toEqual([]);
  });

  it("treats a group update that changes no row as a refusal and writes nothing after it", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(saveGroupDetails(client, viewer, "g1", { group: { name: "A", description: null }, color: "#336699" })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the group. Try again.",
      landed: [],
    });
    expect(statements).toHaveLength(1);
  });

  it("treats a color update that changes no row as a refusal, keeping what landed before it", async () => {
    const { client } = recordingClient((s) => (s.table === "event_calendars" && s.op === "update" ? ok([]) : landed(s)));
    await expect(saveGroupDetails(client, viewer, "g1", { group: { name: "A", description: null }, color: "#336699" })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the group. Try again.",
      landed: ["group"],
    });
  });

  it.each([["no row", ok([])], ["an error", failed()]])("fails a settings upsert with %s", async (_, result) => {
    const { client } = recordingClient((s) => (s.table === "group_settings" ? result : landed(s)));
    await expect(saveGroupDetails(client, viewer, "g1", { color: "#336699", settings: { supper_club_enabled: false } })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the group. Try again.",
      landed: ["color"],
    });
  });
});

describe("prayer team", () => {
  const team = (id: string, members: ({ first_name: string; last_name: string } | null)[]) => ({
    id,
    name: `Team ${id}`,
    team_members: members.map((profiles, i) => ({
      profile_id: `p${i}`,
      profiles: profiles && { ...profiles, preferred_name: null, suffix: null },
    })),
  });

  it("lists the group's teams with the names the leader can see and counts the rest", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "teams" ? ok([team("t1", [{ first_name: "Zed", last_name: "Lee" }, null, { first_name: "Ann", last_name: "Lee" }])]) : ok({ prayer_team_id: "t1" }),
    );
    await expect(readPrayerTeamSetting(client, viewer, "g1")).resolves.toEqual({
      teams: [{ id: "t1", name: "Team t1", memberNames: ["Ann Lee", "Zed Lee"], hiddenCount: 1 }],
      currentId: "t1",
    });
    expect(statements.find((s) => s.table === "teams")?.columns).not.toContain("email");
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("names a hidden person on a team instead of counting them", async () => {
    const { client } = recordingClient((s) => (s.table === "teams" ? ok([team("t1", [null, null])]) : ok({ prayer_team_id: "t1" })), [
      hiddenPerson("p0", "Ruth", "Fixtureton"),
    ]);
    expect((await readPrayerTeamSetting(client, viewer, "g1")).teams).toEqual([
      { id: "t1", name: "Team t1", memberNames: ["Ruth Fixtureton"], hiddenCount: 1 },
    ]);
  });

  it("reads a prayer team that isn't one of the group's teams as off", async () => {
    const { client } = recordingClient((s) => (s.table === "teams" ? ok([]) : ok({ prayer_team_id: "elsewhere" })));
    await expect(readPrayerTeamSetting(client, viewer, "g1")).resolves.toEqual({ teams: [], currentId: null });
  });

  it("fails when the setting can't be read", async () => {
    const { client } = recordingClient((s) => (s.table === "group_settings" ? failed() : ok([])));
    await expect(readPrayerTeamSetting(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("upserts only the prayer team column, and off as null", async () => {
    const { client, statements } = recordingClient(() => ok([{ group_id: "g1" }]));
    await expect(setPrayerTeam(client, viewer, "g1", null)).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "group_settings", op: "upsert", columns: "group_id" });
    expect(statements[0].values).toEqual({ group_id: "g1", prayer_team_id: null, updated_by: "u1", updated_at: expect.any(String) });
  });

  it("treats a prayer team write that changes no row as a refusal", async () => {
    const { client } = recordingClient(() => ok([]));
    await expect(setPrayerTeam(client, viewer, "g1", "t1")).resolves.toEqual({ ok: false, message: "Couldn't save the prayer team. Try again." });
  });
});

describe("privacy and joining", () => {
  it("reads the flags and the church's discovery switch", async () => {
    const { client } = recordingClient((s) =>
      s.table === "groups" ? ok({ is_private: true, join_policy: "open" }) : ok({ group_discovery: true }),
    );
    await expect(readGroupPrivacy(client, viewer, "g1")).resolves.toEqual({ isPrivate: true, policy: "open", discoveryOn: true });
  });

  it("shows the flags without the church's setting, and says it was not read", async () => {
    const { client } = recordingClient((s) => (s.table === "groups" ? ok({ is_private: true, join_policy: "open" }) : failed()));
    await expect(readGroupPrivacy(client, viewer, "g1")).resolves.toEqual({
      isPrivate: true,
      policy: "open",
      discoveryOn: false,
      unreadParts: ["discoveryOn"],
    });
  });

  it("never guesses the flags", async () => {
    const { client } = recordingClient((s) => (s.table === "groups" ? ok(null) : ok({ group_discovery: true })));
    await expect(readGroupPrivacy(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("updates only is_private, and only join_policy", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "g1" }]));
    await setGroupPrivate(client, viewer, "g1", true);
    await setJoinPolicy(client, viewer, "g1", "open");
    expect(statements.map((s) => [s.table, s.op, s.values, s.columns])).toEqual([
      ["groups", "update", { is_private: true }, "id"],
      ["groups", "update", { join_policy: "open" }, "id"],
    ]);
    for (const s of statements) expect(has(s, "eq", "id", "g1") && has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("treats an update that changes no row as a refusal, in the web's words", async () => {
    const { client } = recordingClient(() => ok([]));
    await expect(setGroupPrivate(client, viewer, "g1", true)).resolves.toEqual({ ok: false, message: "Couldn't save the setting. Try again." });
    await expect(setJoinPolicy(client, viewer, "g1", "open")).resolves.toEqual({ ok: false, message: "Couldn't save how people join. Try again." });
  });
});

describe("permissions", () => {
  const profile = (first: string, has_login = true) => ({ first_name: first, last_name: "Lee", preferred_name: null, suffix: null, has_login });

  it("lists members who aren't leaders and can sign in, by name, with their permissions", () => {
    expect(
      permissionPeople(
        [
          { profile_id: "p1", role: "member", profiles: profile("Zed") },
          { profile_id: "p2", role: "leader", profiles: profile("Lead") },
          { profile_id: "p3", role: "member", profiles: profile("NoLogin", false) },
          { profile_id: "p4", role: "member", profiles: profile("Ann") },
        ],
        [
          { profile_id: "p1", permission: "teams" },
          { profile_id: "p2", permission: "members" },
          { profile_id: "p3", permission: "calendar" },
          { profile_id: "p1", permission: "not-a-permission" },
        ],
      ),
    ).toEqual([
      { id: "p4", name: "Ann Lee", permissions: [], teams: [] },
      { id: "p1", name: "Zed Lee", permissions: ["teams"], teams: [] },
    ]);
  });

  it("lists the teams each member is on that give permissions, by name, with what they give", () => {
    expect(
      permissionPeople(
        [
          { profile_id: "p1", role: "member", profiles: profile("Zed") },
          { profile_id: "p4", role: "member", profiles: profile("Ann") },
        ],
        [],
        {
          names: [
            { id: "t2", name: "Setup" },
            { id: "t1", name: "Events" },
            { id: "t3", name: "Greeters" },
          ],
          grants: [
            { team_id: "t1", permission: "calendar" },
            { team_id: "t1", permission: "announcements" },
            { team_id: "t2", permission: "calendar" },
            { team_id: "t2", permission: "not-a-permission" },
            { team_id: "t9", permission: "giving" },
          ],
          seats: [
            { team_id: "t1", profile_id: "p1" },
            { team_id: "t2", profile_id: "p1" },
            { team_id: "t3", profile_id: "p4" },
            { team_id: "t9", profile_id: "p4" },
          ],
        },
      ),
    ).toEqual([
      { id: "p4", name: "Ann Lee", permissions: [], teams: [] },
      {
        id: "p1",
        name: "Zed Lee",
        permissions: [],
        teams: [
          { name: "Events", permissions: ["calendar", "announcements"] },
          { name: "Setup", permissions: ["calendar"] },
        ],
      },
    ]);
  });

  it("reads the roster's names without reading an address", async () => {
    const { client, statements } = recordingClient((s) => ok(s.table === "group_members" ? [{ profile_id: "p1", role: "member", profiles: profile("Ann") }] : []));
    await expect(readGroupPermissions(client, viewer, "g1")).resolves.toEqual([{ id: "p1", name: "Ann Lee", permissions: [], teams: [] }]);
    expect(statements.find((s) => s.table === "group_members")?.columns).toBe(
      "profile_id, role, profiles(first_name, last_name, preferred_name, suffix, has_login)",
    );
    for (const s of statements) expect(has(s, "eq", "org_id", "o1") && has(s, "eq", "group_id", "g1")).toBe(true);
    expect(statements.map((s) => s.table).sort()).toEqual(["group_member_permissions", "group_members", "team_permissions"]);
  });

  it("names a hidden person who can sign in, and leaves out one who can't", async () => {
    const rows = ["h1", "h2"].map((profile_id) => ({ profile_id, role: "member", profiles: null }));
    const { client } = recordingClient((s) => ok(s.table === "group_members" ? rows : []), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill", { has_login: false }),
    ]);
    await expect(readGroupPermissions(client, viewer, "g1")).resolves.toEqual([
      { id: "h1", name: "Ruth Fixtureton", permissions: [], teams: [] },
    ]);
  });

  it("reads the teams that give permissions and who is on them, each scoped to the church", async () => {
    const { client, statements } = pagingClient((s) => {
      if (s.table === "group_members") return ok([{ profile_id: "p1", role: "member", profiles: profile("Ann") }]);
      if (s.table === "team_permissions") return ok([{ team_id: "t1", permission: "calendar" }]);
      if (s.table === "teams") return ok([{ id: "t1", name: "Events" }]);
      if (s.table === "team_members") return ok([{ team_id: "t1", profile_id: "p1" }]);
      return ok([]);
    });
    await expect(readGroupPermissions(client, viewer, "g1")).resolves.toEqual([
      { id: "p1", name: "Ann Lee", permissions: [], teams: [{ name: "Events", permissions: ["calendar"] }] },
    ]);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
    const seats = statements.find((s) => s.table === "team_members")!;
    expect(seats.columns).toBe("team_id, profile_id");
    expect(has(seats, "in", "team_id", ["t1"])).toBe(true);
  });

  it("fails rather than show a team's permission as none when the team reads fail", async () => {
    for (const broken of ["team_permissions", "teams", "team_members"]) {
      const { client } = pagingClient((s) => {
        if (s.table === broken) return failed();
        if (s.table === "team_permissions") return ok([{ team_id: "t1", permission: "calendar" }]);
        return ok([]);
      });
      await expect(readGroupPermissions(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    }
  });

  it("fails rather than show no one when a read fails", async () => {
    const { client } = pagingClient((s) => (s.table === "group_member_permissions" ? failed() : ok([])));
    await expect(readGroupPermissions(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("inserts what was ticked and deletes what was unticked, and nothing else", async () => {
    const { client, statements } = recordingClient((s) =>
      s.op === "insert" ? ok((s.values as unknown[]).map(() => ({}))) : ok([{ permission: "members" }]),
    );
    await expect(savePermissions(client, viewer, "g1", "p1", ["members", "teams"], new Set(["teams", "calendar", "prayer"] as const))).resolves.toEqual({
      ok: true,
    });
    expect(statements[0]).toMatchObject({
      table: "group_member_permissions",
      op: "insert",
      values: [
        { group_id: "g1", profile_id: "p1", permission: "calendar", granted_by: "u1" },
        { group_id: "g1", profile_id: "p1", permission: "prayer", granted_by: "u1" },
      ],
    });
    expect(statements[1]).toMatchObject({ table: "group_member_permissions", op: "delete" });
    expect(has(statements[1], "in", "permission", ["members"])).toBe(true);
    expect(has(statements[1], "eq", "profile_id", "p1")).toBe(true);
    expect(statements).toHaveLength(2);
  });

  it("writes nothing when nothing changed", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(savePermissions(client, viewer, "g1", "p1", ["teams"], new Set(["teams"] as const))).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(0);
  });

  it("treats a delete that removed fewer rows than asked as a refusal, and marks the grant that landed", async () => {
    const { client } = recordingClient((s) => (s.op === "insert" ? ok([{}]) : ok([])));
    await expect(savePermissions(client, viewer, "g1", "p1", ["members"], new Set(["teams"] as const))).resolves.toEqual({
      ok: false,
      message: "Couldn't save the permissions. Reload the page and try again.",
      changed: true,
    });
  });

  it("stops at a refused grant", async () => {
    const { client, statements } = recordingClient(() => failed("42501"));
    await expect(savePermissions(client, viewer, "g1", "p1", ["members"], new Set(["teams"] as const))).resolves.toEqual({
      ok: false,
      message: "Couldn't save the permissions. Reload the page and try again.",
    });
    expect(statements).toHaveLength(1);
  });
});

describe("saveTeamPermissions", () => {
  const message = "Couldn't save the permissions. Reload the page and try again.";

  it("writes what Permissions reads as the team's, and only the difference", async () => {
    const { client, statements } = recordingClient((s) => ok([{ permission: s.op === "insert" ? "calendar" : "members" }]));
    await expect(saveTeamPermissions(client, viewer, "g1", "t1", ["members", "teams"], new Set(["teams", "calendar"] as const))).resolves.toEqual({
      ok: true,
    });
    const written = [{ group_id: "g1", team_id: "t1", permission: "calendar" as const, granted_by: "u1" }];
    expect(statements[0]).toMatchObject({ table: "team_permissions", op: "insert", values: written });
    expect(statements[1]).toMatchObject({ table: "team_permissions", op: "delete" });
    for (const filter of [["org_id", "o1"], ["group_id", "g1"], ["team_id", "t1"]]) expect(has(statements[1], "eq", ...filter)).toBe(true);
    expect(has(statements[1], "in", "permission", ["members"])).toBe(true);
    expect(statements).toHaveLength(2);
    const [person] = permissionPeople(
      [{ profile_id: "p1", role: "member", profiles: { first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null, has_login: true } }],
      [],
      { names: [{ id: "t1", name: "Events" }], grants: written, seats: [{ team_id: "t1", profile_id: "p1" }] },
    );
    expect(person.teams).toEqual([{ name: "Events", permissions: ["calendar"] }]);
  });

  it("reaches the group and team the screen named, through the backend", async () => {
    const { client, statements } = recordingClient(() => ok([{ permission: "calendar" }]));
    const saved = createSupabaseGroupSettings(client).saveTeamPermissions(viewer, "g1", "t1", [], new Set(["calendar"] as const));
    await expect(saved).resolves.toEqual({ ok: true });
    expect(statements).toEqual([
      expect.objectContaining({
        table: "team_permissions",
        values: [{ group_id: "g1", team_id: "t1", permission: "calendar", granted_by: "u1" }],
      }),
    ]);
  });

  it("reports a refused insert, and a delete that removed no row, as failures", async () => {
    await expect(saveTeamPermissions(recordingClient(() => failed("42501")).client, viewer, "g1", "t1", [], new Set(["teams"] as const))).resolves.toEqual({
      ok: false,
      message,
    });
    await expect(saveTeamPermissions(recordingClient(() => ok([])).client, viewer, "g1", "t1", ["teams"], new Set())).resolves.toEqual({ ok: false, message });
  });
});
