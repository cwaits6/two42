import type { DirectoryHouseholdFull, DirectoryPerson, DirectoryRead, GroupMembership } from "@/data/types";

import { directoryOpenPath, paneDates, scopeChoice, scopedDirectory } from "./scopedDirectory";

const group = (groupId: string, name: string): GroupMembership => ({ groupId, name, isLeader: false, permissions: [], color: "#B85C38" });
const A = group("a", "Group A");
const B = group("b", "Group B");

const person = (id: string) => ({ id, first_name: id }) as DirectoryPerson;
const household = (id: string, members: string[], listed = 0) =>
  ({
    id,
    members: members.map((m) => ({ id: m })),
    people: [...members, ...Array.from({ length: listed }, (_, i) => `${id}-listed-${i}`)].map((p) => ({ id: p })),
  }) as unknown as DirectoryHouseholdFull;

const directory: DirectoryRead = {
  people: [person("in-a"), person("in-b"), person("elsewhere")],
  households: [household("ha", ["in-a"]), household("hb", ["in-b"]), household("hx", ["elsewhere"]), household("empty", [])],
  rosters: { a: new Set(["in-a"]), b: new Set(["in-b"]) },
  orgVisible: true,
  discoveryOn: true,
  orgName: "Sample Organization",
  viewerFamilyId: null,
};

const choice = (overrides: Partial<Parameters<typeof scopeChoice>[0]> = {}) =>
  scopeChoice({ memberships: [A, B], activeGroupId: "a", orgVisible: false, orgName: "Sample Organization", chosen: null, ...overrides });

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("scopeChoice", () => {
  it("opens on this group, then offers each other group and all of the member's groups", () => {
    const { options, scope, showControl } = choice();
    expect(scope).toEqual({ kind: "group", groupId: "a" });
    expect(options.map((o) => o.label)).toEqual(["This group", "Group B", "All my groups"]);
    expect(showControl).toBe(true);
  });

  it("offers everyone in the church only when the church lists everyone", () => {
    expect(choice({ orgVisible: true }).options.map((o) => o.label)).toContain("Everyone in Sample Organization");
    expect(choice().options.map((o) => o.value)).not.toContain("org");
  });

  it("hides the choice for a member of one group when the church does not list everyone", () => {
    const { options, showControl } = choice({ memberships: [A] });
    expect(options.map((o) => o.label)).toEqual(["This group"]);
    expect(showControl).toBe(false);
  });

  it("keeps a chosen scope while it is offered, and falls back to this group when it is not", () => {
    expect(choice({ chosen: "mine" }).scope).toEqual({ kind: "mine" });
    expect(choice({ chosen: "org" }).scope).toEqual({ kind: "group", groupId: "a" });
    expect(choice({ chosen: "org", orgVisible: true }).scope).toEqual({ kind: "org" });
  });
});

describe("scopedDirectory", () => {
  it("shows this group's people and the households they belong to", () => {
    const { people, households } = scopedDirectory(directory, { kind: "group", groupId: "a" }, ["a", "b"]);
    expect(ids(people)).toEqual(["in-a"]);
    expect(ids(households)).toEqual(["ha"]);
  });

  it("joins the member's groups for all of them", () => {
    const { people, households } = scopedDirectory(directory, { kind: "mine" }, ["a", "b"]);
    expect(ids(people)).toEqual(["in-a", "in-b"]);
    expect(ids(households)).toEqual(["ha", "hb"]);
  });

  it("shows everyone the member may read for the whole church, leaving out a household with no one to show", () => {
    const { people, households } = scopedDirectory(directory, { kind: "org" }, ["a", "b"]);
    expect(ids(people)).toEqual(["in-a", "in-b", "elsewhere"]);
    expect(ids(households)).toEqual(["ha", "hb", "hx"]);
  });
});

describe("directoryOpenPath", () => {
  const oneGroup = { pageGroupId: "a", membersView: false, scopedGroupId: "b", churchWide: false };
  const allMine = { pageGroupId: "a", membersView: false, scopedGroupId: null, churchWide: false };
  const everyone = { ...allMine, churchWide: true };

  it("carries the one group shown as the scope, so the person's dates in it show", () => {
    expect(directoryOpenPath("person:p1", oneGroup)).toBe("/g/a/directory/person/p1?from=b&scope=b");
    expect(directoryOpenPath("person:p1", { ...oneGroup, membersView: true })).toBe("/g/a/directory/person/p1?group=b&scope=b");
    expect(directoryOpenPath("household:h1", oneGroup)).toBe("/g/a/directory/household/h1?from=b&scope=b");
  });

  it.each([
    ["person:p1", allMine, "/g/a/directory/person/p1"],
    ["person:p1", { ...allMine, membersView: true }, "/g/a/directory/person/p1"],
    ["household:h1", allMine, "/g/a/directory/household/h1"],
    ["person:p1", everyone, "/g/a/directory/person/p1?churchWide=1"],
    ["household:h1", everyone, "/g/a/directory/household/h1?churchWide=1"],
  ])("carries no scope for %s outside a one-group directory", (key, at, path) => {
    expect(directoryOpenPath(key, at)).toBe(path);
  });

  it("carries the scope from a roster on Groups only when its group is the one shown", () => {
    expect(directoryOpenPath("person:p1:c", oneGroup)).toBe("/g/a/directory/person/p1?from=c");
    expect(directoryOpenPath("person:p1:b", { ...oneGroup, membersView: true })).toBe("/g/a/directory/person/p1?from=b&scope=b");
    expect(directoryOpenPath("person:p1:b", allMine)).toBe("/g/a/directory/person/p1?from=b");
  });

  it("opens a roster by its own path", () => {
    expect(directoryOpenPath("roster:c", oneGroup)).toBe("/g/a/directory/roster/c");
  });
});

describe("paneDates", () => {
  const dates = { p1: { since: { year: 2015, month: 9, day: null }, origin: null, changedBy: null, joined: null } };

  it("shows the person's dates in the group the directory is on", () => {
    expect(paneDates(dates, "p1", undefined, "b")).toBe(dates.p1);
    expect(paneDates(dates, "p2", undefined, "b")).toBeUndefined();
  });

  it("shows them from a roster on Groups only when its group is the one shown", () => {
    expect(paneDates(dates, "p1", "b", "b")).toBe(dates.p1);
    expect(paneDates(dates, "p1", "c", "b")).toBeUndefined();
  });
});
