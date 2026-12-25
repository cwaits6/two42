import type { InviteLink } from "@/data/peopleBackend";
import type { DirectoryPerson } from "@/data/types";

import { addCandidates, noCandidatesMessage } from "./addCandidates";
import { detailsErrors, detailsSave, hasChanges as detailsChanged, hiddenLine, savedAfter, type DetailsDraft } from "./detailsDraft";
import { editChanges, hasChanges } from "./editChanges";
import { inviteMeta, linkFor, splitInvites } from "./inviteRows";
import { pickedColor } from "./labelColor";
import { changesRole, memberActions } from "./memberActions";
import { canSave, sourcesDetail, splitPeople, teamLines, tickedLine } from "./permissionsList";
import { settingsSections } from "./sections";

jest.mock("@/config", () => ({ API_URL: "https://two42.io" }));

const leader = { isLeader: true, permissions: [] };
const manager = { isLeader: false, permissions: ["members"] };
const teams = { isLeader: false, permissions: ["teams"] };
const member = { isLeader: false, permissions: [] };

describe("Group settings' sections", () => {
  it.each([
    ["a leader", leader, ["Details", "Requests", "Privacy and joining", "Invite links", "Teams", "Labels", "Permissions"]],
    ["Manage members", manager, ["Requests", "Invite links", "Labels"]],
    ["Manage teams", teams, ["Teams"]],
    ["a member", member, []],
  ])("opens for %s the web's sections in the web's order", (_, group, labels) => {
    expect(settingsSections(group).map((s) => s.label)).toEqual(labels);
  });

  it("opens Details, Requests, Privacy and joining, Invite links, Labels and Permissions in the app", () => {
    expect(settingsSections(leader).filter((s) => s.app && s.label !== "Teams").map((s) => s.label)).toEqual([
      "Details",
      "Requests",
      "Privacy and joining",
      "Invite links",
      "Labels",
      "Permissions",
    ]);
  });

  it("opens Details, Privacy and joining and Permissions as the app's own pages, for leaders only", () => {
    const own = settingsSections(leader).filter((s) => ["details", "privacy", "permissions"].includes(s.app ?? ""));
    expect(own.map((s) => [s.label, s.app, s.needs])).toEqual([
      ["Details", "details", "leader"],
      ["Privacy and joining", "privacy", "leader"],
      ["Permissions", "permissions", "leader"],
    ]);
    expect(settingsSections(manager).some((s) => own.includes(s))).toBe(false);
  });

  it("opens Teams in the app for a leader and for Manage teams", () => {
    for (const group of [leader, teams]) {
      expect(settingsSections(group).find((s) => s.label === "Teams")?.app).toBe("teams");
    }
  });
});

describe("memberActions", () => {
  const membership = (role: "leader" | "member", profileId = "p1") => ({ id: "m1", profileId, role });
  const base = { viewerId: "me", noAccount: false, labelCount: 0 };

  it("gives a leader Edit and Remove for anyone else", () => {
    expect(memberActions({ ...base, group: leader, membership: membership("leader") })).toEqual({ edit: true, remove: true, selfNote: null });
  });

  it("keeps a leader from removing themselves, and says who can", () => {
    expect(memberActions({ ...base, group: leader, membership: membership("leader", "me") })).toEqual({
      edit: true,
      remove: false,
      selfNote: "Another leader can remove you.",
    });
  });

  it("lets Manage members remove members but not leaders, and edit only labels or a member without an account", () => {
    expect(memberActions({ ...base, group: manager, membership: membership("member") })).toEqual({ edit: false, remove: true, selfNote: null });
    expect(memberActions({ ...base, group: manager, membership: membership("leader") })).toEqual({ edit: false, remove: false, selfNote: null });
    expect(memberActions({ ...base, labelCount: 1, group: manager, membership: membership("member") }).edit).toBe(true);
    expect(memberActions({ ...base, noAccount: true, group: manager, membership: membership("member") }).edit).toBe(true);
    expect(memberActions({ ...base, group: manager, membership: membership("member", "me") }).selfNote).toBe(
      "A leader, or another member with Manage members, can remove you.",
    );
  });

  it("gives no one else anything, nor anyone for someone outside the group", () => {
    expect(memberActions({ ...base, group: member, membership: membership("member") })).toEqual({ edit: false, remove: false, selfNote: null });
    expect(memberActions({ ...base, group: teams, membership: membership("member") }).remove).toBe(false);
    expect(memberActions({ ...base, group: leader, membership: undefined }).remove).toBe(false);
  });

  it("offers the role to a leader, for someone with an account", () => {
    expect(changesRole(leader, false)).toBe(true);
    expect(changesRole(leader, true)).toBe(false);
    expect(changesRole(manager, false)).toBe(false);
  });
});

describe("invite links", () => {
  const invite = (over: Partial<InviteLink>): InviteLink => ({
    id: "i1",
    token: "abc123",
    requires_approval: false,
    created_at: "2026-12-01T00:00:00Z",
    expires_at: null,
    max_uses: null,
    revoked_at: null,
    uses: 0,
    creator: null,
    ...over,
  });

  it("builds the link the web builds, on its canonical host", () => {
    expect(linkFor(invite({}))).toBe("https://two42.io/join/abc123");
  });

  it("words a link's card as the web does", () => {
    expect(inviteMeta(invite({ uses: 1 }), "America/New_York")).toBe("Never expires · Used 1 time · Created by a leader");
    expect(
      inviteMeta(
        invite({ max_uses: 10, uses: 2, expires_at: "2026-12-31T12:00:00Z", creator: { first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null } }),
        "America/New_York",
      ),
    ).toBe("Expires December 31, 2026 · Used 2 of 10 · Created by Zoe Dummyfield");
  });

  it("splits active links from past ones, revoked over expired over used up", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const { active, past } = splitInvites(
      [
        invite({ id: "a" }),
        invite({ id: "r", revoked_at: "x", expires_at: "2026-12-01T00:00:00Z" }),
        invite({ id: "e", expires_at: "2026-12-01T00:00:00Z", max_uses: 1, uses: 1 }),
        invite({ id: "u", max_uses: 1, uses: 1 }),
      ],
      now,
    );
    expect(active.map((i) => i.id)).toEqual(["a"]);
    expect(past.map((p) => [p.invite.id, p.status])).toEqual([
      ["r", "revoked"],
      ["e", "expired"],
      ["u", "used_up"],
    ]);
  });
});

describe("Edit member", () => {
  const saved = { firstName: "Ann", lastName: "Lee", email: "", phone: "" };

  it("writes only what changed", () => {
    const changes = editChanges({
      role: "member",
      draftRole: "member",
      applied: ["l1", "l2"],
      draftLabels: new Set(["l2", "l3"]),
      saved,
      details: { ...saved, lastName: "Lee " },
    });
    expect(changes).toEqual({ role: null, add: ["l3"], remove: ["l1"], details: null, memberSince: null, unfinishedDate: false });
    expect(hasChanges(changes)).toBe(true);
  });

  it("sends details and the role only when they differ", () => {
    const changes = editChanges({
      role: "member",
      draftRole: "leader",
      applied: [],
      draftLabels: new Set(),
      saved,
      details: { ...saved, email: "ann@example.test" },
    });
    expect(changes.role).toBe("leader");
    expect(changes.details?.email).toBe("ann@example.test");
    expect(hasChanges(editChanges({ role: "member", draftRole: "member", applied: [], draftLabels: new Set(), saved: null, details: null }))).toBe(false);
  });
});

describe("Edit member's Member since", () => {
  const base = { role: "member" as const, draftRole: "member" as const, applied: [], draftLabels: new Set<string>(), saved: null, details: null };
  const sep2015 = { year: 2015, month: 9, day: null };

  it("is no change when the date is as saved, or the form has no field", () => {
    expect(hasChanges(editChanges({ ...base, since: { saved: sep2015, parts: { month: "9", day: "", year: "2015" } } }))).toBe(false);
    expect(hasChanges(editChanges({ ...base, since: { saved: null, parts: { month: "", day: "", year: "" } } }))).toBe(false);
    expect(editChanges({ ...base, since: null }).memberSince).toBeNull();
    const started = editChanges({ ...base, since: { saved: null, parts: { month: "", day: "", year: "2015" } } });
    expect(started.memberSince).toBeNull();
    expect(hasChanges(started)).toBe(true);
  });

  it("sends a new date, a day added, and a cleared date", () => {
    expect(editChanges({ ...base, since: { saved: null, parts: { month: "9", day: "", year: "2015" } } }).memberSince).toEqual({ date: sep2015 });
    expect(editChanges({ ...base, since: { saved: sep2015, parts: { month: "9", day: "4", year: "2015" } } }).memberSince).toEqual({
      date: { year: 2015, month: 9, day: 4 },
    });
    const cleared = editChanges({ ...base, since: { saved: sep2015, parts: { month: "", day: "", year: "" } } });
    expect(cleared.memberSince).toEqual({ date: null });
    expect(hasChanges(cleared)).toBe(true);
  });
});

describe("Add member", () => {
  const person = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, preferred_name: null }) as DirectoryPerson;
  const people = [person("1", "Zed", "Brown"), person("2", "Ann", "Adams"), person("3", "Bo", "Adams")];

  it("lists everyone not in the group by last name, narrowed by the search", () => {
    expect(addCandidates(people, new Set(["3"]), "").map((p) => p.id)).toEqual(["2", "1"]);
    expect(addCandidates(people, new Set(), "adam").map((p) => p.id)).toEqual(["2", "3"]);
  });

  it("words an empty list as the web does", () => {
    expect(noCandidatesMessage("", "Group A")).toBe("Everyone you can see is already in Group A.");
    expect(noCandidatesMessage("zz", "Group A")).toBe("No one matches your search.");
  });
});

describe("label colors", () => {
  it.each([
    ["#B85C38", "#b85c38"],
    ["#B85C38FF", "#b85c38"],
    ["red", null],
  ])("takes %s from the picker as %s", (value, color) => {
    expect(pickedColor(value)).toBe(color);
  });
});

describe("Details' draft", () => {
  const fields = {
    color: "#B85C38",
    calendar: { calendar_meeting_details: true, calendar_event_notes: true, calendar_event_location: true },
    reminders: { enabled: true, defaultDays: 1 },
    supperClub: false,
    aboutHosting: "",
    chat: true,
  };
  const saved: DetailsDraft = { name: "Group A", description: "Thursdays", fields };

  it("sends nothing when nothing changed, and treats changed space alone as no change", () => {
    expect(detailsSave(saved, saved)).toEqual({});
    expect(detailsChanged(detailsSave(saved, { ...saved, name: " Group A ", description: "Thursdays " }))).toBe(false);
  });

  it("sends only the parts that changed, the text trimmed and a blank description as none", () => {
    expect(detailsSave(saved, { ...saved, description: "  ", fields: { ...fields, supperClub: true } })).toEqual({
      group: { name: "Group A", description: null },
      settings: { supper_club_enabled: true },
    });
    expect(detailsSave(saved, { ...saved, fields: { ...fields, color: "#336699", reminders: { enabled: true, defaultDays: 7 } } })).toEqual({
      color: "#336699",
      settings: { event_reminder_default_days: 7 },
    });
  });

  it("asks for a name and a color text can be read on, in the web's words", () => {
    expect(detailsErrors({ ...saved, name: " " }).name).toBe("Enter a group name.");
    expect(detailsErrors({ ...saved, fields: { ...fields, color: "#888888" } }).color).toBe(
      "Choose a darker or lighter color, so text on it stays easy to read.",
    );
    expect(detailsErrors(saved)).toEqual({ name: undefined, color: undefined });
  });

  it("moves only the baseline of each part that landed", () => {
    const sent = detailsSave(saved, { ...saved, name: "New", description: "", fields: { ...fields, color: "#336699", supperClub: true } });
    expect(savedAfter(saved, sent, ["group"])).toEqual({ ...saved, name: "New", description: "" });
    expect(savedAfter(saved, sent, ["group", "color"]).fields.color).toBe("#336699");
    expect(savedAfter(saved, sent, ["group", "color", "settings"]).fields).toEqual({ ...fields, color: "#336699", supperClub: true });
    expect(savedAfter(saved, sent, [])).toEqual(saved);
  });

  it("sends Group chat with the settings only when the switch changed, and moves its baseline once they land", () => {
    const off = { ...saved, fields: { ...fields, chat: false } };
    expect(detailsChanged(detailsSave(saved, saved))).toBe(false);
    expect(detailsSave(saved, off)).toEqual({ settings: { chat_enabled: false } });
    expect(detailsSave(off, saved)).toEqual({ settings: { chat_enabled: true } });
    expect(detailsSave(saved, { ...off, fields: { ...off.fields, supperClub: true } })).toEqual({
      settings: { supper_club_enabled: true, chat_enabled: false },
    });
    const sent = detailsSave(saved, off);
    expect(savedAfter(saved, sent, ["settings"]).fields.chat).toBe(false);
    expect(savedAfter(saved, sent, []).fields.chat).toBe(true);
    expect(savedAfter(off, detailsSave(off, { ...off, fields: { ...off.fields, supperClub: true } }), ["settings"]).fields.chat).toBe(false);
  });

  it("sends the hosting text only when it changed, null once cleared, and moves its baseline once it lands", () => {
    const withText = { ...saved, fields: { ...fields, aboutHosting: "One\n\nTwo" } };
    const added = detailsSave(saved, { ...saved, fields: { ...fields, aboutHosting: " One\n\nTwo " } });
    expect(added).toEqual({ settings: { supper_about_hosting: "One\n\nTwo" } });
    expect(savedAfter(saved, added, ["settings"])).toEqual(withText);
    expect(savedAfter(saved, added, [])).toEqual(saved);
    const cleared = detailsSave(withText, { ...withText, fields: { ...fields, aboutHosting: " " } });
    expect(cleared).toEqual({ settings: { supper_about_hosting: null } });
    expect(savedAfter(withText, cleared, ["settings"])).toEqual(saved);
    expect(savedAfter(withText, detailsSave(withText, { ...withText, fields: { ...withText.fields, supperClub: true } }), ["settings"]).fields.aboutHosting).toBe("One\n\nTwo");
  });

  it("counts the team members a leader can't see as the web words them", () => {
    expect(hiddenLine(0)).toBeNull();
    expect(hiddenLine(1)).toBe("1 more person whose name you can't see");
    expect(hiddenLine(3)).toBe("3 more people whose names you can't see");
  });
});

describe("Permissions' list", () => {
  const ann = { id: "a", name: "Ann", permissions: ["teams" as const], teams: [] };
  const bo = { id: "b", name: "Bo", permissions: [], teams: [] };
  const events = { name: "Events", permissions: ["calendar" as const, "announcements" as const] };
  const cy = { id: "c", name: "Cy", permissions: [], teams: [events] };

  it("lists holders and offers everyone else as a new grant", () => {
    expect(splitPeople([ann, bo])).toEqual({ holders: [ann], candidates: [bo] });
  });

  it("lists someone a team gives permissions, and still offers them their first of their own", () => {
    expect(splitPeople([ann, bo, cy])).toEqual({ holders: [ann, cy], candidates: [bo, cy] });
    expect(splitPeople([{ ...bo, teams: [{ name: "Greeters", permissions: [] }] }]).holders).toEqual([]);
  });

  it("says where each permission comes from, one to a line", () => {
    expect(sourcesDetail(ann)).toBe("Teams (given directly)");
    expect(sourcesDetail(cy)).toBe("Calendar (from Events team)\nAnnouncements (from Events team)");
    expect(sourcesDetail({ permissions: ["calendar"], teams: [events] })).toBe(
      "Calendar (given directly, from Events team)\nAnnouncements (from Events team)",
    );
  });

  it("lists for the editor only what teams give", () => {
    expect(teamLines({ teams: [events] })).toEqual(["Calendar (from Events team)", "Announcements (from Events team)"]);
    expect(teamLines(ann)).toEqual([]);
  });

  it("saves a new grant only once something is ticked, and any edit", () => {
    expect(canSave(false, false, 2)).toBe(false);
    expect(canSave(false, true, 0)).toBe(false);
    expect(canSave(false, true, 1)).toBe(true);
    expect(canSave(true, true, 0)).toBe(true);
  });

  it("says what is ticked by role where the ticks match one", () => {
    expect(tickedLine(new Set())).toBe("Nothing ticked yet.");
    expect(tickedLine(new Set(["calendar", "announcements"] as const))).toBe("Ticked: Event planner");
    expect(tickedLine(new Set(["calendar", "giving"] as const))).toBe("Ticked: Calendar, Giving");
  });
});
