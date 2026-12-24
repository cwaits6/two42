import type { AnswerNoticesBackend } from "@/data/answerNotices";
import type { Event, Viewer } from "@/data/types";
import { ANSWER_NOTICES_FAILED, DEFAULT_ANSWER_CHOICE, takesAnswers, type AnswerChoice } from "@/shared/answerNotices";

/** Each host's own choice for each event, kept on the event or its series. */
export function createDemoAnswerNotices({
  events,
  me,
  manages,
  switches,
}: {
  events: Event[];
  me: () => string;
  /** Whether the signed-in person can edit the event. */
  manages: (viewer: Viewer, event: Event) => Promise<boolean>;
  /** Their switches for "Answers to events you host". */
  switches: (viewer: Viewer) => Promise<{ push_answers: boolean; email_answers: boolean }>;
}): AnswerNoticesBackend {
  const choices = new Map<string, AnswerChoice>();
  const keyOf = (eventId: string) => `${eventId}|${me()}`;

  return {
    async answerNotices(viewer, _groupId, eventId) {
      const event = events.find((e) => e.id === eventId);
      const edited = events.filter((e) => e.series_id === eventId);
      if (!event || !takesAnswers(event, edited, viewer.timeZone, new Date())) return null;
      const { push_answers: push, email_answers: email } = await switches(viewer);
      return { choice: choices.get(keyOf(eventId)) ?? DEFAULT_ANSWER_CHOICE, push, email, repeats: !!event.recurrence_frequency };
    },
    async saveAnswerChoice(viewer, eventId, choice) {
      const event = events.find((e) => e.id === eventId);
      if (!event || !(await manages(viewer, event))) return { ok: false, message: ANSWER_NOTICES_FAILED };
      choices.set(keyOf(eventId), choice);
      return { ok: true };
    },
  };
}
