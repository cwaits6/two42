import { EMPTY_WITHOUT_ACCOUNT_DRAFT } from "@/shared/memberWithoutAccount";
import { INVITE_HAS_ACCOUNT, INVITE_IN_USE } from "@/shared/memberAccountResponse";

import { createDemoBackend } from "./backend";
import { DEMO_NO_ACCOUNT_PERSON, DEMO_PENDING_PERSON } from "./churchAdmin";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const GROUP_A = DEMO_GROUPS[0].id;
const GROUP_B = DEMO_GROUPS[1].id;
const LEADER = "zoe.dummyfield@example.test";
const ADMIN = "admin@local.dev";

const signInTo = async (backend: ReturnType<typeof createDemoBackend>, email: string) => {
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return (await backend.viewer())!;
};
const add = async (backend: ReturnType<typeof createDemoBackend>, groupId: string, firstName: string, email = "") => {
  await backend.addMemberWithoutAccount(groupId, { ...EMPTY_WITHOUT_ACCOUNT_DRAFT, firstName, lastName: "Newly", email });
};

describe("a demo member without an account", () => {
  it("is invited by the group's leader, which saves the address", async () => {
    const backend = createDemoBackend();
    const viewer = await signInTo(backend, LEADER);
    await add(backend, GROUP_B, "Ann");
    const [id] = await backend.convertibleMembers(GROUP_B);
    expect(await backend.inviteMember(GROUP_B, id, "Ann.Newly@example.test")).toEqual({ sent: true });
    const { people } = await backend.directory(viewer, [GROUP_B]);
    expect(people.find((p) => p.id === id)?.email).toBe("ann.newly@example.test");
  });

  it("refuses an address another person has, with the web's words", async () => {
    const backend = createDemoBackend();
    await signInTo(backend, LEADER);
    await add(backend, GROUP_B, "Ann");
    await add(backend, GROUP_B, "Bea", "bea@example.test");
    const [ann] = await backend.convertibleMembers(GROUP_B);
    // The simulator flow types the church admin's address.
    for (const held of ["henry.mockingham@example.test", ADMIN]) {
      expect(await backend.inviteMember(GROUP_B, ann, held)).toEqual({ sent: false, error: INVITE_HAS_ACCOUNT, field: "email" });
    }
    expect(await backend.inviteMember(GROUP_B, ann, "bea@example.test")).toEqual({ sent: false, error: INVITE_IN_USE, field: "email" });
  });

  it("is linked to an approved account alone", async () => {
    const backend = createDemoBackend();
    const viewer = await signInTo(backend, ADMIN);
    await add(backend, GROUP_A, "Ann");
    const [id] = await backend.convertibleMembers(GROUP_A);
    expect((await backend.memberGroups(viewer, id)).map((g) => g.id)).toEqual([GROUP_A]);
    const accounts = await backend.churchAccounts(viewer);
    expect(accounts.some((a) => a.name === "Henry Mockingham")).toBe(true);
    expect(accounts.some((a) => a.id === id || a.id === DEMO_NO_ACCOUNT_PERSON || a.id === DEMO_PENDING_PERSON)).toBe(false);
    expect(await backend.requestLink(GROUP_A, id, accounts[0].id)).toEqual({ ok: true });
    expect(await backend.requestLink(GROUP_A, id, DEMO_PENDING_PERSON)).toMatchObject({ ok: false });
    expect(await backend.memberGroups(viewer, DEMO_NO_ACCOUNT_PERSON)).toEqual([]);
  });

  it("offers nothing to a member who doesn't manage the group", async () => {
    const backend = createDemoBackend();
    const viewer = await signInTo(backend, ADMIN);
    await add(backend, GROUP_A, "Ann");
    const [id] = await backend.convertibleMembers(GROUP_A);
    const [account] = await backend.churchAccounts(viewer);
    await backend.auth.signOut();
    const member = await signInTo(backend, "henry.mockingham@example.test");
    expect(await backend.convertibleMembers(GROUP_A)).toEqual([]);
    expect(await backend.churchAccounts(member)).toEqual([]);
    expect(await backend.inviteMember(GROUP_A, id, "ann@example.test")).toMatchObject({ sent: false });
    expect(await backend.requestLink(GROUP_A, id, account.id)).toMatchObject({ ok: false });
  });
});
