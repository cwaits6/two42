import type { FundMethodInput } from "@/shared/givingFunds";
import { emptyLessonDraft } from "@/shared/lessonDraft";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const ZOE = "zoe.dummyfield@example.test";
const HENRY = "henry.mockingham@example.test";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const groupB = (await backend.memberships(viewer)).find((g) => g.name === "Group B")!;
  return { backend, viewer, groupB };
}

const off = { enabled: false, custom: "" };
const methods: FundMethodInput = { venmo: { enabled: true, custom: "@new" }, paypal: off, cashapp: off, zelle: off, wallet: off };

describe("demo lessons", () => {
  it("lets the group's leader add, save and delete a lesson and a series", async () => {
    const { backend, viewer, groupB } = await signIn(ZOE);
    const added = await backend.addSeries(viewer, groupB.groupId, { name: "Acts", teacher: "" });
    if (!added.ok) throw new Error("not added");
    const draft = { ...emptyLessonDraft([added.series], added.series.id), title: "Pentecost", video_url: "https://example.test/p" };
    expect(await backend.addLesson(viewer, groupB.groupId, draft)).toEqual({ ok: true });
    const lesson = (await backend.lessons(viewer, groupB.groupId)).lessons.find((l) => l.title === "Pentecost")!;
    expect(lesson).toMatchObject({ series_id: added.series.id, created_by: viewer.userId });
    expect(await backend.saveLesson(viewer, groupB.groupId, lesson.id, { ...draft, summary: "Done." })).toEqual({ ok: true });
    expect((await backend.manageSeries(viewer, groupB.groupId)).find((s) => s.id === added.series.id)?.lessonCount).toBe(1);
    expect(await backend.deleteSeries(viewer, groupB.groupId, added.series.id)).toEqual({ ok: true });
    expect((await backend.lesson(viewer, groupB.groupId, lesson.id))!.lesson.series_id).toBeNull();
    expect(await backend.deleteLesson(viewer, groupB.groupId, lesson.id)).toEqual({ ok: true });
    expect(await backend.deleteLesson(viewer, groupB.groupId, lesson.id)).toMatchObject({ ok: false });
  });

  it("lets a member edit the lesson they added and nothing else", async () => {
    const { backend, viewer, groupB } = await signIn(HENRY);
    const { lesson } = await backend.lessonForm(viewer, groupB.groupId, "1e000000-0000-0000-0000-000000000007");
    expect(lesson?.created_by).toBe(viewer.userId);
    const draft = { ...emptyLessonDraft([]), title: "Where to Begin", video_url: "https://example.test/w" };
    expect(await backend.saveLesson(viewer, groupB.groupId, lesson!.id, draft)).toEqual({ ok: true });
    expect(await backend.deleteLesson(viewer, groupB.groupId, lesson!.id)).toMatchObject({ ok: false });
    expect(await backend.saveLesson(viewer, groupB.groupId, "1e000000-0000-0000-0000-000000000008", draft)).toMatchObject({ ok: false });
    expect(await backend.addLesson(viewer, groupB.groupId, draft)).toMatchObject({ ok: false });
    expect(await backend.addSeries(viewer, groupB.groupId, { name: "Acts", teacher: "" })).toMatchObject({ ok: false });
  });
});

describe("demo funds", () => {
  it("shows the leader the funds hidden from members, and lets them confirm and reopen them", async () => {
    const { backend, viewer, groupB } = await signIn(ZOE);
    const read = await backend.give(viewer, groupB);
    expect(read.canManageGiving).toBe(true);
    expect(read.hidden?.map((f) => f.name)).toEqual(["Retreat Scholarships", "Christmas Baskets"]);

    const review = read.hidden![0];
    const form = await backend.fundForm(viewer, groupB.groupId, review.id);
    expect(form.fund?.needs_review).toBe(true);
    expect(form.members.length).toBeGreaterThan(0);
    const payload = { ...form.fund!, steward_id: form.fund!.steward_id! };
    expect(await backend.saveFund(viewer, groupB.groupId, review.id, payload, methods, true)).toEqual({ ok: true, id: review.id });

    const retired = read.hidden![1];
    expect(await backend.setFundLive(viewer, groupB.groupId, retired, true, read.today)).toEqual({ ok: true });
    const after = await backend.give(viewer, groupB);
    expect(after.funds.map((f) => f.name)).toEqual(["Class Coffee Fund", "Retreat Scholarships", "Christmas Baskets"]);
    expect(after.hidden).toEqual([]);
  });

  it("lets a member add a fund to themselves only, and see their own fund waiting on a leader", async () => {
    const { backend, viewer, groupB } = await signIn(HENRY);
    const read = await backend.give(viewer, groupB);
    expect(read.canManageGiving).toBe(false);
    expect(read.funds.find((f) => f.name === "Class Coffee Fund")?.canManage).toBe(true);
    expect(read.hidden?.map((f) => f.name)).toEqual(["Retreat Scholarships"]);

    const payload = { name: "Snacks", description: null, steward_id: viewer.userId, co_steward_id: null, steward_role: null, retire_on: null };
    expect(await backend.saveFund(viewer, groupB.groupId, null, { ...payload, steward_id: "someone-else" }, methods, false)).toMatchObject({
      ok: false,
    });
    const added = await backend.saveFund(viewer, groupB.groupId, null, payload, methods, false);
    expect(added).toMatchObject({ ok: true });
    // Only a leader confirms a fund.
    expect(await backend.saveFund(viewer, groupB.groupId, "91000000-0000-0000-0000-000000000004", payload, methods, true)).toMatchObject({
      ok: false,
    });
    // Not theirs to change.
    expect(await backend.deleteFund(viewer, groupB.groupId, "91000000-0000-0000-0000-000000000005")).toMatchObject({ ok: false });
    if (added.ok) expect(await backend.deleteFund(viewer, groupB.groupId, added.id)).toEqual({ ok: true });
  });

  it("keeps a fund a member retired under their hidden funds, where they reopen it, and shows them no one else's", async () => {
    const { backend, viewer, groupB } = await signIn(HENRY);
    const before = await backend.give(viewer, groupB);
    const coffee = before.funds.find((f) => f.name === "Class Coffee Fund")!;
    expect(await backend.setFundLive(viewer, groupB.groupId, { id: coffee.id, retire_on: null }, false, before.today)).toEqual({ ok: true });

    const retired = await backend.give(viewer, groupB);
    expect(retired.funds.map((f) => f.name)).not.toContain("Class Coffee Fund");
    // Christmas Baskets is retired too, and goes to someone else.
    expect(retired.hidden?.map((f) => f.name).sort()).toEqual(["Class Coffee Fund", "Retreat Scholarships"]);

    const mine = retired.hidden!.find((f) => f.id === coffee.id)!;
    expect(await backend.setFundLive(viewer, groupB.groupId, mine, true, retired.today)).toEqual({ ok: true });
    const after = await backend.give(viewer, groupB);
    expect(after.funds.map((f) => f.name)).toContain("Class Coffee Fund");
    expect(after.hidden?.map((f) => f.name)).toEqual(["Retreat Scholarships"]);
  });
});
