import type { GroupMembership, Viewer } from "@/data/types";
import { bringListSave } from "@/screens/supperClub/bringChoices";
import { findCard, supperPage } from "@/screens/supperClub/supperPage";
import { signUpInput, signUpSetup, startForm } from "@/screens/supperClub/supperSignUp";

import { DEMO_GROUPS } from "./seedPeople";
import { createDemoSupper, DEMO_ABOUT_HOSTING, DEMO_SUPPER, seedDemoSupper } from "./supperClub";
import { createDemoSupperLeader } from "./supperLeader";

const person = (n: number) => `a0000000-0000-0000-0000-000000000${n}`;
const AVA = person(101);
const ETHAN = person(108);
const HENRY = person(111);
const ZOE = person(116);
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((g) => g.id);

/** One demo Supper club, seen by whoever `as()` last named. */
function demo() {
  let me = AVA;
  const backend = createDemoSupper(() => me);
  const viewer = () => ({ userId: me, orgId: "o1", timeZone: "America/New_York" }) as Viewer;
  const group = (groupId: string, isLeader = false): GroupMembership => ({ groupId, name: "", isLeader, permissions: [], color: "" });
  return {
    backend,
    viewer,
    as: (id: string) => void (me = id),
    page: async (groupId = GROUP_A, isLeader = false) =>
      supperPage(await backend.supperClub(viewer(), group(groupId, isLeader)), viewer(), groupId, new Date()),
    read: (groupId: string, isLeader = false) => backend.supperClub(viewer(), group(groupId, isLeader)),
  };
}

describe("the demo Supper club", () => {
  it("is on for the two groups with a rotation", async () => {
    const { backend, viewer } = demo();
    await expect(backend.supperClubEnabled(viewer(), GROUP_A)).resolves.toBe(true);
    await expect(backend.supperClubEnabled(viewer(), DEMO_GROUPS[2].id)).resolves.toBe(false);
  });

  it("gives each group its own hosting text", async () => {
    const { read } = demo();
    expect((await read(GROUP_A)).aboutHosting).toBe(DEMO_ABOUT_HOSTING[GROUP_A]);
    expect((await read(GROUP_B)).aboutHosting).toBe(DEMO_ABOUT_HOSTING[GROUP_B]);
  });

  it("shows a guest their table, the host's address and what they bring", async () => {
    const { page, backend, viewer } = demo();
    const shown = await page();
    expect(shown.kind).toBe("table");
    const next = findCard(shown, DEMO_SUPPER.nextSupper)!;
    expect(next).toMatchObject({ heading: "Your next supper", host: "Henry and Chloe", bringing: "Dessert", isHost: false, bringList: null });
    expect(next.address).toContain("Example Drive");
    expect(next.foodNotes).toEqual([]);
    expect(findCard(shown, DEMO_SUPPER.laterSupper)).toMatchObject({ host: "You", isHost: true, canMove: true });
    await expect(backend.nextSupper(viewer(), GROUP_A)).resolves.toMatchObject({
      isHost: false,
      hostNames: "Henry and Chloe",
      reply: "going",
      bringing: "Dessert",
    });
  });

  it("shows the host who is coming, their food needs and the bring list", async () => {
    const { page, as } = demo();
    as(HENRY);
    const next = findCard(await page(), DEMO_SUPPER.nextSupper)!;
    expect(next.isHost).toBe(true);
    expect(next.foodNotes).toEqual([{ names: "Grace and Owen", notes: "Owen is vegetarian." }]);
    expect(next.bringList?.guests.map((g) => [g.names, g.item])).toEqual([
      ["Ava and Noah", "Dessert"],
      ["Grace and Owen", null],
    ]);
  });

  it("saves a reply", async () => {
    const { backend, viewer, page } = demo();
    await expect(backend.supperReply(viewer(), DEMO_SUPPER.nextSupper, AVA, "not_going")).resolves.toEqual({ ok: true });
    expect(findCard(await page(), DEMO_SUPPER.nextSupper)!.replies[AVA]).toBe("not_going");
    await expect(backend.supperReply(viewer(), "missing", AVA, "going")).resolves.toMatchObject({ ok: false });
  });

  it("shows a guest what the host set: what they bring, the new date and the length", async () => {
    const { backend, viewer, page, as } = demo();
    as(HENRY);
    const list = findCard(await page(), DEMO_SUPPER.nextSupper)!.bringList!;
    const choices = { [list.guests[0].partyId]: { pick: "Bread", text: "" } };
    await expect(backend.supperSaveBringList(viewer(), bringListSave(list, choices))).resolves.toEqual({ ok: true });
    await expect(backend.supperLength(viewer(), DEMO_SUPPER.nextSupper, 180)).resolves.toEqual({ ok: true });
    const moved = await backend.supperMove(DEMO_SUPPER.nextSupper, "2031-01-05T23:30:00.000Z");
    expect(moved).toMatchObject({ ok: true, notice: { kind: "success" } });

    as(AVA);
    const card = findCard(await page(), DEMO_SUPPER.nextSupper)!;
    expect(card).toMatchObject({ bringing: "Bread", length: "3 hours", startsAt: "2031-01-05T23:30:00.000Z" });
    expect(card.replies[AVA]).toBeUndefined();
  });

  it("refuses to move a supper into the past and keeps its replies", async () => {
    const { backend, page } = demo();
    const before = findCard(await page(), DEMO_SUPPER.nextSupper)!;
    await expect(backend.supperMove(DEMO_SUPPER.nextSupper, "2020-01-01T00:00:00.000Z")).resolves.toEqual({
      ok: false,
      message: "Pick a date in the future.",
    });
    expect(findCard(await page(), DEMO_SUPPER.nextSupper)).toMatchObject({ startsAt: before.startsAt, replies: before.replies });
  });

  it("refuses to move a supper that has started, as the database does", async () => {
    const { backend } = demo();
    const later = Date.parse("2090-01-01T00:00:00.000Z");
    const now = jest.spyOn(Date, "now").mockReturnValue(later);
    try {
      await expect(backend.supperMove(DEMO_SUPPER.nextSupper, "2091-01-05T23:30:00.000Z")).resolves.toEqual({
        ok: false,
        message: "This supper has already happened, so it can't be moved.",
      });
    } finally {
      now.mockRestore();
    }
  });

  it("takes someone off the waiting list", async () => {
    const { backend, viewer, page, as } = demo();
    as(ETHAN);
    const standing = await page();
    expect(standing).toMatchObject({ kind: "standing", withdraw: { copy: { label: "Leave the waiting list" } } });
    if (standing.kind !== "standing" || !standing.withdraw) throw new Error("no waiting list");
    await expect(backend.supperWithdraw(viewer(), standing.withdraw.partyId, "Leave the waiting list")).resolves.toEqual({ ok: true });
    expect(await page()).toMatchObject({ kind: "standing", line: "You've withdrawn from this rotation.", withdraw: null });
    await expect(backend.nextSupper(viewer(), GROUP_A)).resolves.toBeNull();
  });

  it("signs a leader up while sign-ups are open, then removes the sign-up", async () => {
    const { backend, viewer, page, read, as } = demo();
    as(ZOE);
    expect(await page(GROUP_B, true)).toMatchObject({ kind: "open", windowOpen: true, signedUp: false });
    const setup = signUpSetup(await read(GROUP_B, true), viewer(), GROUP_B, new Date())!;
    const form = { ...startForm(setup), canHost: true, unavailable: [setup.dates[0].value], foodNotes: "No shellfish" };
    await expect(backend.supperSignUp(viewer(), signUpInput(setup, form, null))).resolves.toEqual({ ok: true });

    const saved = signUpSetup(await read(GROUP_B, true), viewer(), GROUP_B, new Date())!;
    expect(saved.existing).toMatchObject({ canHost: true, foodNotes: "No shellfish", unavailable: [setup.dates[0].value] });
    expect(await page(GROUP_B, true)).toMatchObject({ signedUp: true });
    await expect(backend.supperSignUp(viewer(), signUpInput(setup, form, null))).resolves.toMatchObject({
      ok: false,
      message: "Someone in this party is already signed up for this rotation.",
    });

    const closed = (await read(GROUP_A)).rotation!.id;
    await expect(backend.supperSignUp(viewer(), { ...signUpInput(setup, form, null), rotationId: closed })).resolves.toMatchObject({
      ok: false,
      message: "Sign-ups are closed.",
    });

    await expect(backend.supperRemoveSignUp(viewer(), saved.existing!.partyId)).resolves.toEqual({ ok: true });
    expect(await page(GROUP_B, true)).toMatchObject({ signedUp: false });
  });

  it("makes a calendar link and remembers the member has one", async () => {
    const { backend, read } = demo();
    expect((await read(GROUP_A)).hasFeedLink).toBe(false);
    await expect(backend.supperFeedLink()).resolves.toMatchObject({ ok: true });
    expect((await read(GROUP_A)).hasFeedLink).toBe(true);
  });
});

describe("deleting a demo rotation", () => {
  it("refuses a changed stage and leaves the rotation as it was", async () => {
    const store = seedDemoSupper();
    const before = structuredClone(store);
    await expect(createDemoSupperLeader(store).supperRotationDelete(DEMO_SUPPER.rotationA, "open")).resolves.toEqual({
      ok: false,
      message: "The rotation has changed. Refresh and try again.",
    });
    expect(store).toEqual(before);
  });

  it("takes everything the rotation holds, and only clears the link of one started from it", async () => {
    const store = seedDemoSupper();
    const next = store.rotations.find((r) => r.id === DEMO_SUPPER.rotationB)!;
    next.previous_rotation_id = DEMO_SUPPER.rotationA;
    const leader = createDemoSupperLeader(store);
    await expect(leader.supperRotationDelete(DEMO_SUPPER.rotationA, "published")).resolves.toEqual({
      ok: true,
      notice: { kind: "success", text: "Rotation deleted." },
    });
    expect(store.rotations).toEqual([{ ...next, previous_rotation_id: null }]);
    expect(store.dates.map((d) => d.rotation_id)).toEqual([DEMO_SUPPER.rotationB, DEMO_SUPPER.rotationB]);
    for (const rows of ["parties", "members", "addresses", "notes", "seats", "suppers", "replies", "contributions"] as const) {
      expect([rows, store[rows]]).toEqual([rows, []]);
    }
    await expect(leader.supperRotationDelete(DEMO_SUPPER.rotationA, "published")).resolves.toMatchObject({ ok: false });
  });
});
