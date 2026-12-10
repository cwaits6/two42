import { ENTRY_REMOVED, NOT_A_MEMBER } from "@/data/about";
import { summaryParagraphs } from "@/screens/about/aboutSummary";
import { joinRowState } from "@/shared/joining";

import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const [GROUP_A, GROUP_B, GROUP_C] = DEMO_GROUPS.map((group) => group.id);
const OPEN = "c0000000-0000-0000-0000-00000000000d";
const MEMBER = "henry.mockingham@example.test";
const LEADER = "zoe.dummyfield@example.test";
const ADMIN = "admin@local.dev";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo Find a group", () => {
  it("offers a member one group to join and one to ask to join, and a group to request", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    const found = await backend.findAGroup(viewer);
    expect(found.discoveryOn).toBe(true);
    expect(found.creation).toEqual({ kind: "request", label: "Request a group" });
    expect(Object.fromEntries(found.groups.map((g) => [g.name, joinRowState(g)]))).toEqual({
      "Group A": "member",
      "Group B": "member",
      "Group C": "request",
      "Group D": "join",
    });
  });

  it("puts a joined group in the member's groups at once", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    await expect(backend.joinGroup(OPEN)).resolves.toEqual({ ok: true, outcome: "joined" });
    expect((await backend.memberships(viewer)).map((g) => g.name)).toEqual(["Group A", "Group B", "Group D"]);
    const row = (await backend.directoryGroups(viewer)).find((g) => g.id === OPEN)!;
    expect(joinRowState(row)).toBe("member");
    expect((await backend.directory(viewer, [OPEN])).rosters[OPEN].has(viewer.userId)).toBe(true);
    expect((await backend.people(viewer, OPEN)).some((p) => p.id === viewer.userId)).toBe(true);
    await expect(backend.joinGroup(OPEN)).resolves.toEqual({ ok: false, message: "You're already in this group." });
  });

  it("shows a request to join as sent, and leaves the member out of the group", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    await expect(backend.joinGroup(GROUP_C)).resolves.toEqual({ ok: true, outcome: "requested" });
    const row = (await backend.findAGroup(viewer)).groups.find((g) => g.id === GROUP_C)!;
    expect(joinRowState(row)).toBe("requested");
    expect((await backend.memberships(viewer)).map((g) => g.groupId)).toEqual([GROUP_A, GROUP_B]);
  });

  it("lists a member's group request as waiting, once", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    const group = { name: "Men's Breakfast", description: null };
    await expect(backend.addGroup(viewer, group, null)).resolves.toEqual({
      ok: false,
      message: "Your church does not let members add groups.",
    });
    await expect(backend.requestGroup(viewer, group)).resolves.toMatchObject({ ok: true, request: { name: "Men's Breakfast" } });
    await expect(backend.requestGroup(viewer, group)).resolves.toEqual({
      ok: false,
      message: "You already asked for a group with this name.",
    });
    expect((await backend.findAGroup(viewer)).pendingRequests.map((r) => r.name)).toEqual(["Men's Breakfast"]);
  });

  it("keeps a member's waiting request listed after the church stops taking requests", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    await backend.requestGroup(viewer, { name: "Men's Breakfast", description: null });
    await backend.saveGroupCreationPolicy(viewer, "admins");
    await expect(backend.findAGroup(viewer)).resolves.toMatchObject({
      creation: null,
      pendingRequests: [{ name: "Men's Breakfast" }],
    });
  });

  it("lets the church admin add a group they lead, or name its leader and stay out of it", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect((await backend.findAGroup(viewer)).creation).toEqual({ kind: "create", label: "Add a group" });
    const own = await backend.addGroup(viewer, { name: "Choir", description: "Sundays, 8:00 am" }, null);
    expect(own).toMatchObject({ ok: true, viewerIsLeader: true });
    expect((await backend.memberships(viewer)).at(-1)).toMatchObject({ name: "Choir", isLeader: true });

    const choices = await backend.leaderChoices(viewer);
    const zoe = choices.find((choice) => choice.name === "Zoe Dummyfield")!;
    expect(choices.map((choice) => choice.name)).not.toContain("Riley Sampleton");
    const theirs = await backend.addGroup(viewer, { name: "Ushers", description: null }, zoe.id);
    expect(theirs).toMatchObject({ ok: true, viewerIsLeader: false });
    expect((await backend.memberships(viewer)).map((g) => g.name)).not.toContain("Ushers");
    expect((await backend.findAGroup(viewer)).groups.map((g) => g.name)).toContain("Ushers");
  });

  it("gives a member no one to choose as leader", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    await expect(backend.leaderChoices(viewer)).resolves.toEqual([]);
  });
});

describe("demo About", () => {
  it("has a written page for the groups the flows open, and an unwritten one", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    const about = await backend.groupAbout(viewer, GROUP_A);
    expect(summaryParagraphs(about.summary).length).toBe(2);
    expect(about.meeting).toBe("Meets Thursday evenings.");
    expect(about.leaders.map((l) => [l.person?.first_name, l.title])).toEqual([
      ["Local", "Leader"],
      ["Ava", "Host"],
    ]);
    await expect(backend.groupAbout(viewer, GROUP_C)).resolves.toEqual({
      summary: null,
      meeting: "Meets Sunday afternoons.",
      leaders: [],
    });
  });

  it("keeps a leader's edit: an added member, a new title, the order and the summary", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const candidates = await backend.aboutCandidates(viewer, GROUP_B);
    const caleb = candidates.find((p) => p.first_name === "Caleb")!;
    expect(candidates.map((p) => p.last_name)).toEqual([...candidates.map((p) => p.last_name)].sort());
    await expect(
      backend.saveAbout(viewer, GROUP_B, {
        summary: "[]",
        leaders: {
          added: [{ profile_id: caleb.id, title: "Host", bio: "" }],
          edited: [{ profile_id: viewer.userId, title: "Teacher" }],
          removed: [],
          order: [caleb.id, viewer.userId],
        },
      }),
    ).resolves.toEqual({ ok: true });
    const about = await backend.groupAbout(viewer, GROUP_B);
    expect(about.summary).toBe("[]");
    expect(about.leaders.map((l) => [l.person?.first_name, l.title, l.bio])).toEqual([
      ["Caleb", "Host", ""],
      ["Zoe", "Teacher", "Teaches most weeks."],
    ]);
  });

  it("refuses what the app's save refuses", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const outsider = "a0000000-0000-0000-0000-000000000101";
    await expect(
      backend.saveAbout(viewer, GROUP_B, {
        leaders: { added: [{ profile_id: outsider, title: "", bio: "" }], edited: [], removed: [], order: [viewer.userId, outsider] },
      }),
    ).resolves.toEqual({ ok: false, message: NOT_A_MEMBER });
    await expect(
      backend.saveAbout(viewer, GROUP_B, { leaders: { added: [], edited: [{ profile_id: outsider, title: "Host" }], removed: [] } }),
    ).resolves.toEqual({ ok: false, message: ENTRY_REMOVED });
    const member = await signIn(MEMBER);
    await expect(member.backend.saveAbout(member.viewer, GROUP_A, { summary: "[]" })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the About page. Try again.",
    });
  });
});
