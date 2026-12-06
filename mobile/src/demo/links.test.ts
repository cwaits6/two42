import { createDemoLinks, DEMO_LINKS, type DemoLinkWorld } from "./links";

const OPEN = "c0000000-0000-0000-0000-00000000000d";
const APPROVAL = "c0000000-0000-0000-0000-00000000000c";

function world(overrides: Partial<DemoLinkWorld> = {}) {
  const joined = new Set<string>();
  const w: DemoLinkWorld = {
    signedIn: () => true,
    householdOf: () => null,
    inGroup: (id) => joined.has(id),
    join: (id, open) => {
      if (open) joined.add(id);
    },
    groupName: (id) => (id === OPEN ? "Group D" : id === APPROVAL ? "Group C" : undefined),
    teamGroup: () => null,
    ...overrides,
  };
  return createDemoLinks(w, { open: OPEN, approval: APPROVAL }, { id: "f1", name: "Sampleton" });
}

describe("the demo's links", () => {
  it("serves the open and approval invites, and a dead one", async () => {
    const links = world();
    await expect(links.groupInvite(DEMO_LINKS.openInvite)).resolves.toMatchObject({ kind: "live", groupName: "Group D", viewer: "can_join" });
    await expect(links.groupInvite(DEMO_LINKS.deadInvite)).resolves.toEqual({ kind: "invalid" });
    await expect(links.joinGroupInvite(DEMO_LINKS.openInvite)).resolves.toEqual({ ok: true, outcome: "joined" });
    await expect(links.groupInvite(DEMO_LINKS.openInvite)).resolves.toMatchObject({ viewer: "member" });
    await expect(links.joinGroupInvite(DEMO_LINKS.approvalInvite)).resolves.toEqual({ ok: true, outcome: "requested" });
  });

  it("shows the request form to someone signed out", async () => {
    const links = world({ signedIn: () => false });
    await expect(links.groupInvite(DEMO_LINKS.approvalInvite)).resolves.toMatchObject({ viewer: "signed_out" });
    await expect(links.householdInvite(DEMO_LINKS.householdInvite)).resolves.toMatchObject({
      viewer: "signed_out",
      inviteEmail: "riley.sampleton@example.test",
    });
  });

  it("serves a live, a used and a dead setup link", async () => {
    const links = world();
    await expect(links.verifySetupLink(DEMO_LINKS.setup)).resolves.toMatchObject({ kind: "live" });
    await expect(links.verifySetupLink(DEMO_LINKS.usedSetup)).resolves.toEqual({ kind: "set_up" });
    await expect(links.verifySetupLink("other")).resolves.toEqual({ kind: "invalid" });
  });
});
