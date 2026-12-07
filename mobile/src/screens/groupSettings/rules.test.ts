import type { InviteLink } from "@/data/peopleBackend";
import type { DirectoryPerson } from "@/data/types";

import { addCandidates, noCandidatesMessage } from "./addCandidates";
import { editChanges, hasChanges } from "./editChanges";
import { inviteMeta, linkFor, splitInvites } from "./inviteRows";
import { pickedColor } from "./labelColor";
import { changesRole, memberActions } from "./memberActions";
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

  it("opens Requests, Invite links and Labels in the app and the rest on the web", () => {
    expect(settingsSections(leader).filter((s) => s.app).map((s) => s.label)).toEqual(["Requests", "Invite links", "Labels"]);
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
    expect(changes).toEqual({ role: null, add: ["l3"], remove: ["l1"], details: null });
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
