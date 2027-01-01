import { FEEDBACK_EMPTY } from "@/data/accountWrites";
import type { Backend } from "@/data/backend";
import { LAST_CHURCH_ADMIN_MESSAGE } from "@/shared/deletionCopy";

import { createDemoBackend } from "./backend";

const MEMBER = "henry.mockingham@example.test";
const LEADER = "zoe.dummyfield@example.test";
const CHURCH_ADMIN = "admin@local.dev";

const realFetch = global.fetch;
const fetchMock = jest.fn(() => {
  throw new Error("the demo backend must not make a request");
});

beforeEach(() => {
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  global.fetch = realFetch;
});

async function signedIn(email: string) {
  const backend: Backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: "password123" });
  const viewer = (await backend.viewer())!;
  return { backend, viewer };
}

describe("demo account settings", () => {
  it("starts with every push on and event email off where a push comes, and keeps a change", async () => {
    const { backend, viewer } = await signedIn(MEMBER);
    const first = await backend.noticeChoices(viewer);
    const off = Object.entries(first).filter(([, on]) => !on).map(([choice]) => choice);
    expect(off).toEqual(["email_reminders", "email_requests", "email_answers"]);
    await expect(backend.saveNoticeChoice(viewer, "push_reminders", false)).resolves.toEqual({ ok: true });
    await expect(backend.noticeChoices(viewer)).resolves.toEqual({ ...first, push_reminders: false });
  });

  it("takes feedback under the web's rules", async () => {
    const { backend } = await signedIn(MEMBER);
    await expect(backend.sendFeedback("idea", "  ")).resolves.toEqual({ ok: false, error: FEEDBACK_EMPTY });
    await expect(backend.sendFeedback("idea", "a".repeat(2001))).resolves.toMatchObject({ ok: false });
    await expect(backend.sendFeedback("problem", "The calendar is blank.")).resolves.toEqual({ ok: true });
  });

  it("builds a data file with the route's top-level keys", async () => {
    const { backend } = await signedIn(MEMBER);
    await backend.sendFeedback("idea", "More suppers");
    const result = await backend.exportOwnData();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = JSON.parse(result.json);
    expect(Object.keys(data)).toEqual([
      "profile",
      "household",
      "household_entries",
      "groups",
      "teams",
      "rsvps",
      "event_item_sign_ups",
      "event_item_household_sign_ups",
      "event_items_added",
      "supper_club_sign_ups",
      "supper_club_replies",
      "serving_turns",
      "prayer_requests",
      "prayer_comments",
      "funds_you_receive",
      "feedback",
      "group_requests",
      "access_requests",
    ]);
    expect(data.profile.first_name).toBe("Henry");
    expect(data.household.family_name).toBe("Mockingham");
    expect(data.feedback).toEqual([expect.objectContaining({ type: "idea", message: "More suppers" })]);
  });

  it("puts a household added in this session in the data file and the delete review", async () => {
    const { backend } = await signedIn(MEMBER);
    await backend.addOwnHousehold("Mockingham Family");
    const result = await backend.exportOwnData();
    expect(result.ok && JSON.parse(result.json).household.family_name).toBe("Mockingham Family");
    const review = await backend.deletionReview();
    expect(review.kind === "review" && review.copy.goes.join(" ")).toContain("Mockingham Family");
  });

  it("puts the name the member saved in the data file", async () => {
    const { backend, viewer } = await signedIn(MEMBER);
    await backend.saveProfile(viewer, { first_name: "Hank" });
    const result = await backend.exportOwnData();
    expect(result.ok && JSON.parse(result.json).profile.first_name).toBe("Hank");
  });

  it("puts the household's saved details, its added people and a joined group in the data file and the delete review", async () => {
    const { backend, viewer } = await signedIn(MEMBER);
    const { profile } = (await backend.ownProfile(viewer))!;
    const householdId = profile.family_id!;
    await backend.saveHousehold(viewer, householdId, { family_name: "Mockingham-Hale", city: "Riverton" });
    await backend.addHouseholdPerson(householdId, {
      first_name: "Pip",
      last_name: "Mockingham",
      preferred_name: null,
      relationship: "child",
      birth_month: null,
      birth_day: null,
      birth_year: null,
      graduation_year: null,
      is_class_member: false,
    });
    await expect(backend.joinGroup("c0000000-0000-0000-0000-00000000000d")).resolves.toMatchObject({ ok: true });
    const result = await backend.exportOwnData();
    if (!result.ok) throw new Error("expected a data file");
    const data = JSON.parse(result.json);
    expect(data.household).toMatchObject({ family_name: "Mockingham-Hale", city: "Riverton" });
    expect(data.household_entries).toContainEqual({ first_name: "Pip", last_name: "Mockingham", relationship: "child" });
    expect(data.groups).toContainEqual({ group: "Group D", role: "member" });
    const review = await backend.deletionReview();
    expect(review.kind === "review" && review.copy.stays[0]).toContain("Mockingham-Hale");
  });

  it("reviews a member's delete with their shared household staying", async () => {
    const { backend } = await signedIn(MEMBER);
    const review = await backend.deletionReview();
    expect(review).toMatchObject({ kind: "review", copy: { title: "Delete your account?" } });
    if (review.kind !== "review") return;
    expect(review.copy.stays[0]).toBe("The Mockingham household, and everyone else's details in it");
    expect(review.copy.goes).toHaveLength(6);
    expect(review.copy.goes.join(" ")).toMatch(/family/i);
  });

  it("names the group a leader would leave with no leader", async () => {
    const { backend } = await signedIn(LEADER);
    const review = await backend.deletionReview();
    expect(review.kind).toBe("review");
    if (review.kind !== "review") return;
    expect(review.copy.stays).toContain("Group B, with no leader until a church admin adds one");
  });

  it("refuses the only church admin", async () => {
    const { backend } = await signedIn(CHURCH_ADMIN);
    await expect(backend.deletionReview()).resolves.toEqual({ kind: "refused", message: LAST_CHURCH_ADMIN_MESSAGE.self });
  });

  it("deletes nothing and calls no server", async () => {
    const { backend, viewer } = await signedIn(MEMBER);
    await expect(backend.deleteOwnAccount()).resolves.toEqual({ kind: "deleted", notice: null });
    await expect(backend.ownProfile(viewer)).resolves.not.toBeNull();
  });
});
