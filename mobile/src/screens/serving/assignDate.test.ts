import type { TeamRosterRead } from "@/data/servingBackend";

import { addSomeoneNew, assignablePeople, chosenIds, choosing, joinThenAssign, servingLine, startingChoice } from "./assignDate";

const person = (id: string, first: string, last: string, family_id: string | null = null, relationship: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id,
  relationship,
  has_login: true,
});
const henry = { ...person("h", "Henry", "Mockingham", "f1", "primary"), is_leader: false };
const chloe = { ...person("c", "Chloe", "Mockingham", "f1", "spouse"), is_leader: false };
const ava = { ...person("a", "Ava", "Sampleton", "f2", "primary"), is_leader: true };
// Ava's spouse is in the group and not on the team.
const noah = person("n", "Noah", "Sampleton", "f2", "spouse");
const read: TeamRosterRead = { members: [ava, henry, chloe], candidates: [noah], coupleHouseholds: ["f1", "f2"], hiddenCount: 0 };

describe("the list's choice", () => {
  const { members, others } = assignablePeople(read);

  it("offers a couple only when both are on the team", () => {
    expect(members.map((m) => m.spouse?.id)).toEqual([undefined, "c", "h"]);
    expect(others.map((m) => [m.name, m.spouse])).toEqual([["Noah Sampleton", undefined]]);
  });

  it("offers no couple in a household with more than two such people on the team", () => {
    const third = { ...person("t", "Theo", "Mockingham", "f1", "spouse"), is_leader: false };
    expect(assignablePeople({ ...read, members: [henry, chloe, third] }).members.every((m) => !m.spouse)).toBe(true);
  });

  it("opens on whoever is on the date", () => {
    expect(startingChoice(members, [])).toEqual({ picked: null, who: "one" });
    expect(startingChoice(members, ["h"])).toEqual({ picked: "h", who: "one" });
    expect(startingChoice(members, ["c", "h"])).toEqual({ picked: "c", who: "both" });
    expect(startingChoice(members, ["a", "h"])).toEqual({ picked: null, who: "one" });
  });

  it("starts a couple on both, and saves the part chosen", () => {
    const choice = choosing(members, "h");
    expect(chosenIds(members, choice)).toEqual(["h", "c"]);
    expect(chosenIds(members, { picked: "h", who: "one" })).toEqual(["h"]);
    expect(chosenIds(members, { picked: "h", who: "spouse" })).toEqual(["c"]);
    expect(chosenIds(members, choosing(members, "n"))).toEqual(["n"]);
    expect(chosenIds(members, { picked: null, who: "both" })).toEqual([]);
  });

  it("says who is serving", () => {
    expect(servingLine(members, ["h", "c"], "Nov 8")).toBe("Henry & Chloe Mockingham are serving on Nov 8.");
    expect(servingLine(members, ["c"], "Nov 8")).toBe("Chloe Mockingham is serving on Nov 8.");
  });
});

const TARGET = { teamId: "t1", teamName: "Welcome desk", date: "2026-11-08", groupId: "g1", groupName: "Young Families", day: "Nov 8" };
const DRAFT = { firstName: " Ruth ", lastName: "Rowe", email: "", phone: "" };
const WITH_EMAIL = { ...DRAFT, email: " ruth@example.test " };

function steps() {
  const calls: string[] = [];
  const step = <T,>(name: string, answer: T) =>
    jest.fn(async (..._args: unknown[]): Promise<T> => {
      calls.push(name);
      return answer;
    });
  return {
    calls,
    addMemberWithoutAccount: step("add", { added: true, id: "p1", errors: null } as Awaited<ReturnType<Parameters<typeof addSomeoneNew>[0]["addMemberWithoutAccount"]>>),
    servingSetMember: step("team", { ok: true, message: "Added." }),
    servingAssign: step("date", { ok: true, message: "" }),
    inviteMemberWithoutAccount: step("invite", { ok: true } as { ok: true } | { ok: false; message: string }),
  };
}

describe("joinThenAssign", () => {
  const isaac = { id: "i", name: "Isaac Seedly" };

  it("joins the team, then takes the date", async () => {
    const s = steps();
    await expect(joinThenAssign(s, TARGET, isaac)).resolves.toEqual({ ok: true, joined: true, message: "" });
    expect(s.calls).toEqual(["team", "date"]);
    expect(s.servingSetMember).toHaveBeenCalledWith(isaac, { id: "t1", name: "Welcome desk" }, true);
    expect(s.servingAssign).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", signupId: undefined }, ["i"]);
  });

  it("keeps them on the team when the date fails, and says so", async () => {
    const s = steps();
    s.servingAssign.mockResolvedValue({ ok: false, message: "Someone is already on that date." });
    await expect(joinThenAssign(s, TARGET, isaac)).resolves.toEqual({
      ok: false,
      joined: true,
      message: "Added Isaac Seedly to Welcome desk, but the date wasn't saved: Someone is already on that date.",
    });
  });

  it("takes no date when joining fails", async () => {
    const s = steps();
    s.servingSetMember.mockResolvedValue({ ok: false, message: "Isaac Seedly is already on Welcome desk." });
    await expect(joinThenAssign(s, TARGET, isaac)).resolves.toEqual({ ok: false, joined: false, message: "Isaac Seedly is already on Welcome desk." });
    s.servingSetMember.mockRejectedValue(new Error("down"));
    await expect(joinThenAssign(s, TARGET, isaac)).resolves.toMatchObject({
      joined: false,
      message: "Couldn't add Isaac Seedly to Welcome desk. Check your connection and try again.",
    });
    expect(s.servingAssign).not.toHaveBeenCalled();
  });
});

describe("addSomeoneNew", () => {
  it("adds to the group, the team and the date, with no invite without an email", async () => {
    const s = steps();
    await expect(addSomeoneNew(s, TARGET, DRAFT, true)).resolves.toEqual({
      added: true,
      result: { ok: true, message: "Ruth Rowe is serving on Nov 8." },
    });
    expect(s.calls).toEqual(["add", "team", "date"]);
    expect(s.addMemberWithoutAccount).toHaveBeenCalledWith("g1", DRAFT);
    expect(s.servingSetMember).toHaveBeenCalledWith({ id: "p1", name: "Ruth Rowe" }, { id: "t1", name: "Welcome desk" }, true);
  });

  it("changes a filled date's sign-up", async () => {
    const s = steps();
    await addSomeoneNew(s, { ...TARGET, signupId: "s1" }, DRAFT, true);
    expect(s.servingAssign).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", signupId: "s1" }, ["p1"]);
  });

  it("sends the invite last, only when it is on", async () => {
    const s = steps();
    await expect(addSomeoneNew(s, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: { ok: true, message: "Ruth Rowe is serving on Nov 8. We emailed them an invite to two42." },
    });
    expect(s.calls).toEqual(["add", "team", "date", "invite"]);
    expect(s.inviteMemberWithoutAccount).toHaveBeenCalledWith("g1", "p1", "ruth@example.test");
    const off = steps();
    await addSomeoneNew(off, TARGET, WITH_EMAIL, false);
    expect(off.calls).toEqual(["add", "team", "date"]);
  });

  it("puts a refused add beside the fields and does nothing after it", async () => {
    const s = steps();
    s.addMemberWithoutAccount.mockResolvedValue({ added: false, errors: { phone: "Enter a valid phone number." } });
    await expect(addSomeoneNew(s, TARGET, DRAFT, true)).resolves.toEqual({ added: false, errors: { phone: "Enter a valid phone number." } });
    expect(s.servingSetMember).not.toHaveBeenCalled();
  });

  it.each(["answers unknown", "throws"])("does nothing after an add that %s, since it may have landed", async (how) => {
    const s = steps();
    if (how === "throws") s.addMemberWithoutAccount.mockRejectedValue(new Error("down"));
    else s.addMemberWithoutAccount.mockResolvedValue({ added: false, unknown: true, errors: null });
    await expect(addSomeoneNew(s, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: { ok: false, message: "Couldn't confirm that Ruth Rowe was added. Check the Directory before you add them again." },
    });
    expect(s.servingSetMember).not.toHaveBeenCalled();
    expect(s.servingAssign).not.toHaveBeenCalled();
    expect(s.inviteMemberWithoutAccount).not.toHaveBeenCalled();
  });

  it("puts someone whose email was refused on the date, sends no invite and says why", async () => {
    const s = steps();
    s.addMemberWithoutAccount.mockResolvedValue({ added: true, id: "p1", errors: { email: "Someone in this church already uses that email." } });
    await expect(addSomeoneNew(s, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: { ok: true, message: "Ruth Rowe is serving on Nov 8. Someone in this church already uses that email." },
    });
    expect(s.calls).toEqual(["team", "date"]);
  });

  it("says why the email was refused when the team or the date fails too", async () => {
    const refused = { added: true, id: "p1", errors: { email: "Someone in this church already uses that email." } };
    const team = steps();
    team.addMemberWithoutAccount.mockResolvedValue(refused);
    team.servingSetMember.mockResolvedValue({ ok: false, message: "Couldn't add Ruth Rowe to Welcome desk. Try again." });
    await expect(addSomeoneNew(team, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: {
        ok: false,
        message:
          "Added Ruth Rowe to Young Families. Couldn't add Ruth Rowe to Welcome desk. Try again. Someone in this church already uses that email.",
      },
    });
    const date = steps();
    date.addMemberWithoutAccount.mockResolvedValue(refused);
    date.servingAssign.mockResolvedValue({ ok: false, message: "Someone is already on that date." });
    await expect(addSomeoneNew(date, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: {
        ok: false,
        message:
          "Added Ruth Rowe to Welcome desk, but the date wasn't saved: Someone is already on that date. Someone in this church already uses that email.",
      },
    });
  });

  it("says which step failed, and keeps the ones before it", async () => {
    const team = steps();
    team.servingSetMember.mockResolvedValue({ ok: false, message: "Couldn't add Ruth Rowe to Welcome desk. Try again." });
    await expect(addSomeoneNew(team, TARGET, DRAFT, true)).resolves.toEqual({
      added: true,
      result: { ok: false, message: "Added Ruth Rowe to Young Families. Couldn't add Ruth Rowe to Welcome desk. Try again." },
    });
    expect(team.servingAssign).not.toHaveBeenCalled();
    const date = steps();
    date.servingAssign.mockResolvedValue({ ok: false, message: "Someone is already on that date." });
    await expect(addSomeoneNew(date, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: { ok: false, message: "Added Ruth Rowe to Welcome desk, but the date wasn't saved: Someone is already on that date." },
    });
    expect(date.inviteMemberWithoutAccount).not.toHaveBeenCalled();
    const invite = steps();
    invite.inviteMemberWithoutAccount.mockResolvedValue({ ok: false, message: "We can't invite that email address. Ask them for another one." });
    await expect(addSomeoneNew(invite, TARGET, WITH_EMAIL, true)).resolves.toEqual({
      added: true,
      result: {
        ok: false,
        message: "Ruth Rowe is serving on Nov 8, but the invite wasn't sent: We can't invite that email address. Ask them for another one.",
      },
    });
  });
});
