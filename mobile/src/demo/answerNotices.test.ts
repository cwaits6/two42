import type { Event, Viewer } from "@/data/types";

import { createDemoAnswerNotices } from "./answerNotices";

const viewer = { userId: "mia", timeZone: "America/New_York" } as Viewer;
const weekly = {
  id: "s1", group_id: "g1", series_id: null, start_time: "2026-01-01T15:00:00Z", end_time: null, is_rsvp_enabled: true,
  recurrence_frequency: "weekly", recurrence_end_mode: "never",
} as unknown as Event;
const over = { ...weekly, id: "e2", recurrence_frequency: null } as Event;

it("keeps each host's own choice, and refuses anyone who is not one", async () => {
  const who = { me: "mia" };
  const notices = createDemoAnswerNotices({
    events: [weekly, over],
    me: () => who.me,
    manages: async () => who.me !== "ned",
    switches: async () => ({ push_answers: false, email_answers: true }),
  });
  expect(await notices.answerNotices(viewer, "g1", "s1")).toEqual({ choice: "daily", push: false, email: true, repeats: true });
  expect(await notices.saveAnswerChoice(viewer, "s1", "off")).toEqual({ ok: true });
  expect(await notices.answerNotices(viewer, "g1", "s1")).toMatchObject({ choice: "off" });
  who.me = "lead";
  expect(await notices.answerNotices(viewer, "g1", "s1")).toMatchObject({ choice: "daily" });
  who.me = "ned";
  expect((await notices.saveAnswerChoice(viewer, "s1", "each")).ok).toBe(false);
  expect(await notices.answerNotices(viewer, "g1", "e2")).toBeNull();
});
