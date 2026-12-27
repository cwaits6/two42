import { readFileSync } from "fs";
import { pathToFileURL } from "url";

import { ICON_CHOICES, iconChoice } from "./iconChoices";
import { canDeleteTeam, hiddenLine, matchesQuery, nextTeamOrder, rosterRowActions, teamPageTools, teamsPageAccess } from "./teamManage";
import { dateKey, keyDate, requestsChange, settingsDraft, settingsErrors, settingsInput, teamChatChange, toggleDay, withSchedule } from "./teamSettingsDraft";

const REPO = new URL("../../../../", pathToFileURL(`${__dirname}/`));

describe("a team page's tools", () => {
  const base = { isLeader: false, managesTeams: false, isTeamLead: false, prayerTeamId: null, permissionTeamIds: [] as string[] | undefined, teamId: "t1", signUpsOn: true };

  it.each([
    ["a member", {}, { canManage: false, canManageRoster: false, canAssign: false, noRosterLine: null }],
    ["a team lead", { isTeamLead: true }, { canManage: true, canManageRoster: true, canAssign: true, noRosterLine: null }],
    ["Manage teams", { managesTeams: true }, { canManage: true, canManageRoster: true, canAssign: true, noRosterLine: null }],
    ["a leader", { isLeader: true, managesTeams: true }, { canManage: true, canManageRoster: true, canAssign: true, noRosterLine: null }],
    [
      "Manage teams on the prayer team",
      { managesTeams: true, prayerTeamId: "t1" },
      { canManage: true, canManageRoster: false, canAssign: false, noRosterLine: "Only a leader or the team's lead changes who is on the prayer team." },
    ],
    [
      "Manage teams while the prayer team can't be read",
      { managesTeams: true, prayerTeamId: undefined },
      {
        canManage: true,
        canManageRoster: false,
        canAssign: false,
        noRosterLine: "Couldn't check which team is the prayer team. Reload the page to change who is on this team.",
      },
    ],
    ["a leader on the prayer team", { isLeader: true, managesTeams: true, prayerTeamId: "t1" }, { canManageRoster: true, noRosterLine: null }],
    ["the prayer team's lead", { isTeamLead: true, prayerTeamId: "t1" }, { canManageRoster: true }],
    [
      "Manage teams on a team that gives permissions",
      { managesTeams: true, permissionTeamIds: ["t1"] },
      { canManage: true, canManageRoster: false, canAssign: false, noRosterLine: "Only a leader changes who is on a team that gives permissions." },
    ],
    [
      "the lead of a team that gives permissions",
      { isTeamLead: true, permissionTeamIds: ["t1"] },
      { canManage: true, canManageRoster: false, noRosterLine: "Only a leader changes who is on a team that gives permissions." },
    ],
    [
      "a member of a team that gives permissions",
      { permissionTeamIds: ["t1"] },
      { canManage: false, canManageRoster: false, noRosterLine: null },
    ],
    ["a leader on a team that gives permissions", { isLeader: true, managesTeams: true, permissionTeamIds: ["t1"] }, { canManageRoster: true, noRosterLine: null }],
    ["Manage teams while another team gives permissions", { managesTeams: true, permissionTeamIds: ["t2"] }, { canManageRoster: true, noRosterLine: null }],
    [
      "Manage teams when team permissions couldn't be read",
      { managesTeams: true, permissionTeamIds: undefined },
      {
        canManageRoster: false,
        noRosterLine: "Couldn't check whether this team gives permissions. Reload the page to change who is on this team.",
      },
    ],
    ["a team lead while sign-ups are off", { isTeamLead: true, signUpsOn: false }, { canManage: true, canAssign: false }],
  ])("gives %s what the web's team page does", (_, over, expected) => {
    expect(teamPageTools({ ...base, ...over })).toMatchObject(expected);
  });
});

describe("the Teams page's rights", () => {
  it("gives Manage teams the full roster except the prayer team's, which is a leader's or its lead's", () => {
    const viewer = { isLeader: false, managesTeams: true, ledTeamIds: ["t2"], prayerTeamId: "t2", permissionTeamIds: [] as string[] | undefined };
    expect(teamsPageAccess(viewer, "t1")).toBe("full");
    expect(teamsPageAccess(viewer, "t2")).toBe("non-leads");
    expect(teamsPageAccess({ ...viewer, ledTeamIds: [] }, "t2")).toBeNull();
    expect(teamsPageAccess({ ...viewer, prayerTeamId: undefined }, "t1")).toBeNull();
    expect(teamsPageAccess({ ...viewer, isLeader: true }, "t2")).toBe("full");
    expect(teamsPageAccess({ ...viewer, managesTeams: false }, "t1")).toBeNull();
    expect(teamsPageAccess({ ...viewer, managesTeams: false }, "t2")).toBe("non-leads");
  });

  it("leaves a team that gives permissions to a leader, its lead and Manage teams included", () => {
    const viewer = { isLeader: false, managesTeams: true, ledTeamIds: ["t1"], prayerTeamId: null, permissionTeamIds: ["t1"] as string[] | undefined };
    expect(teamsPageAccess(viewer, "t1")).toBeNull();
    expect(teamsPageAccess(viewer, "t2")).toBe("full");
    expect(teamsPageAccess({ ...viewer, isLeader: true }, "t1")).toBe("full");
    expect(teamsPageAccess({ ...viewer, permissionTeamIds: undefined }, "t2")).toBeNull();
  });

  it("lets only a leader delete the prayer team, or any team while it can't be read", () => {
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: "t2", permissionTeamIds: [] }, "t1")).toBe(true);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: "t2", permissionTeamIds: [] }, "t2")).toBe(false);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: undefined, permissionTeamIds: [] }, "t1")).toBe(false);
    expect(canDeleteTeam({ isLeader: true, prayerTeamId: undefined, permissionTeamIds: [] }, "t2")).toBe(true);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: null, permissionTeamIds: [] }, "t1")).toBe(true);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: null, permissionTeamIds: ["t1"] }, "t1")).toBe(false);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: null, permissionTeamIds: ["t1"] }, "t2")).toBe(true);
    expect(canDeleteTeam({ isLeader: false, prayerTeamId: null, permissionTeamIds: undefined }, "t2")).toBe(false);
    expect(canDeleteTeam({ isLeader: true, prayerTeamId: null, permissionTeamIds: ["t1"] }, "t1")).toBe(true);
  });

  it("puts a new team after the last", () => {
    expect(nextTeamOrder([])).toBe(0);
    expect(nextTeamOrder([{ display_order: 4 }, { display_order: 1 }])).toBe(5);
  });
});

describe("a roster row's actions", () => {
  const member = (over: { is_leader?: boolean; has_login?: boolean } = {}) => ({
    id: "p1",
    first_name: "Ava",
    last_name: "Sampleton",
    preferred_name: null,
    suffix: null,
    avatar_url: null,
    family_id: null,
    relationship: "primary",
    has_login: true,
    is_leader: false,
    ...over,
  });

  it("on a team's own page removes only people who aren't leads, and changes no lead", () => {
    expect(rosterRowActions("full", false, member())).toEqual({ lead: null, remove: true });
    expect(rosterRowActions("full", false, member({ is_leader: true }))).toEqual({ lead: null, remove: false });
  });

  it("on the Teams page gives the full roster the lead switch, for someone who can sign in or already leads", () => {
    expect(rosterRowActions("full", true, member())).toEqual({ lead: "make", remove: true });
    expect(rosterRowActions("full", true, member({ is_leader: true }))).toEqual({ lead: "remove", remove: true });
    expect(rosterRowActions("full", true, member({ has_login: false }))).toEqual({ lead: null, remove: true });
    expect(rosterRowActions("non-leads", true, member({ is_leader: true }))).toEqual({ lead: null, remove: false });
    expect(rosterRowActions("non-leads", true, member())).toEqual({ lead: null, remove: true });
    expect(rosterRowActions(null, true, member())).toEqual({ lead: null, remove: false });
  });

  it("says how many on the team the viewer can't see", () => {
    expect(hiddenLine(0)).toBeNull();
    expect(hiddenLine(1)).toBe("1 on this team is not visible to you.");
    expect(hiddenLine(3)).toBe("3 on this team are not visible to you.");
  });

  it("finds a person by any of their names", () => {
    expect(matchesQuery(member(), "Ava Sampleton", "samp")).toBe(true);
    expect(matchesQuery(member(), "Ava Sampleton", "zed")).toBe(false);
    expect(matchesQuery(member(), "Ava Sampleton", " ")).toBe(true);
  });
});

describe("Team settings", () => {
  const saved = {
    enabled: true,
    reminder_days: [5],
    schedule: "set" as const,
    window_weeks: 10,
    date_from: "2027-01-03",
    date_to: "2027-03-28",
    extra_weeks: 2,
    send_hour: 7,
  };

  it("starts a never-saved team from the web dialog's defaults", () => {
    expect(settingsDraft(null)).toEqual({
      enabled: false,
      reminderDays: [4, 5],
      schedule: "rolling",
      windowWeeks: "8",
      dateFrom: "",
      dateTo: "",
      extraWeeks: 0,
      sendHour: 9,
      sendHourChosen: false,
      teamChat: true,
      requests: false,
    });
  });

  it("starts People can ask to join where the team has it, and saves it only when the switch changed", () => {
    const saved = settingsDraft(null, true, true);
    expect(saved.requests).toBe(true);
    expect(requestsChange(saved, { ...saved, teamChat: false })).toBeNull();
    const off = { ...saved, requests: false };
    expect(JSON.stringify(off)).not.toBe(JSON.stringify(saved));
    expect(requestsChange(saved, off)).toBe(false);
    expect(requestsChange(off, saved)).toBe(true);
  });

  it("starts Team chat where the team has it", () => {
    expect(settingsDraft(null, false).teamChat).toBe(false);
    expect(settingsDraft(null, true).teamChat).toBe(true);
  });

  it("dirties the draft with Team chat and saves it only when the switch changed", () => {
    const saved = settingsDraft(null, true);
    expect(teamChatChange(saved, { ...saved, extraWeeks: 2 })).toBeNull();
    const off = { ...saved, teamChat: false };
    expect(JSON.stringify(off)).not.toBe(JSON.stringify(saved));
    expect(teamChatChange(saved, off)).toBe(false);
    expect(teamChatChange(off, saved)).toBe(true);
  });

  it("keeps Team chat out of the row the other settings save", () => {
    expect(settingsInput({ ...settingsDraft(null, true), teamChat: false }, null)).not.toHaveProperty("teamChat");
  });

  it("starts Set dates with a week from today, and keeps dates already held", () => {
    const today = new Date(2026, 11, 28);
    expect(withSchedule(settingsDraft(null), "set", today)).toMatchObject({ dateFrom: "2026-12-28", dateTo: "2027-01-04" });
    const held = { ...settingsDraft(null), dateFrom: "2027-02-01", dateTo: "2027-03-01" };
    expect(withSchedule(held, "set", today)).toMatchObject({ dateFrom: "2027-02-01", dateTo: "2027-03-01" });
  });

  it("checks the weeks for Rolling and the dates for Set dates, in the web's words", () => {
    expect(settingsErrors({ ...settingsDraft(null), windowWeeks: "40" })).toEqual({ weeks: "Enter a whole number from 1 to 26." });
    expect(settingsErrors({ ...settingsDraft(null), schedule: "set" })).toEqual({ dates: "Choose a From date and a To date." });
    expect(settingsErrors(settingsDraft(saved))).toEqual({});
  });

  it("keeps a Set dates team's weeks and an hour nobody picked, as the web does", () => {
    expect(settingsInput(settingsDraft(saved), saved)).toEqual({ ...saved, reminder_days: [5] });
    const rolling = { ...settingsDraft(null), schedule: "rolling" as const, windowWeeks: "4", dateFrom: "2027-01-03" };
    expect(settingsInput(rolling, null)).toMatchObject({ window_weeks: 4, date_from: null, date_to: null, send_hour: null });
    expect(settingsInput({ ...rolling, sendHour: 18, sendHourChosen: true }, null).send_hour).toBe(18);
  });

  it("keeps reminder days in week order", () => {
    expect(toggleDay([4, 5], 1)).toEqual([1, 4, 5]);
    expect(toggleDay([1, 4, 5], 4)).toEqual([1, 5]);
  });

  it("turns the picker's date into the stored day and back", () => {
    expect(dateKey(new Date(2027, 0, 3))).toBe("2027-01-03");
    expect(dateKey(keyDate("2027-03-28", new Date()))).toBe("2027-03-28");
    const fallback = new Date(2026, 11, 7);
    expect(keyDate("", fallback)).toBe(fallback);
  });
});

describe("team icons", () => {
  it("offers the web picker's suggestions, in its order", () => {
    const web = readFileSync(new URL("app/g/[groupId]/settings/teams/IconPicker.tsx", REPO), "utf8");
    const suggested = /const SUGGESTED = \[([\s\S]*?)\]/.exec(web)?.[1] ?? "";
    expect(ICON_CHOICES.map((c) => c.name)).toEqual([...suggested.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]));
  });

  it("names an icon as the web does, and keeps one the app can't draw", () => {
    expect(iconChoice("hand-helping")).toEqual({ label: "Hand Helping", icon: "handRaised" });
    expect(iconChoice("rocket")).toEqual({ label: "Rocket", icon: null });
    expect(iconChoice(null)).toEqual({ label: "Choose an icon", icon: null });
  });
});
