import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import {
  ANSWER_NOTICES_FAILED,
  DEFAULT_ANSWER_CHOICE,
  takesAnswers,
  type AnswerChoice,
  type AnswerNoticesState,
} from "@/shared/answerNotices";
import { fetchAll } from "@/shared/fetchAll";

import { ReadError, type WriteResult } from "./backend";
import type { Event, Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/[id]";

/** When a host is told about answers to an event. `eventId` is always the event itself or its series, never one date of it. */
export type AnswerNoticesBackend = {
  /** Null when the event has no answers to come. Ask only for a host; throws ReadError when it couldn't be read. */
  answerNotices(viewer: Viewer, groupId: string, eventId: string): Promise<AnswerNoticesState | null>;
  saveAnswerChoice(viewer: Viewer, eventId: string, choice: AnswerChoice): Promise<WriteResult>;
};

export function createSupabaseAnswerNotices(client: SupabaseClient): AnswerNoticesBackend {
  return {
    async answerNotices(viewer, groupId, eventId) {
      const dates = () => client.from("events").select("*").eq("org_id", viewer.orgId).eq("group_id", groupId);
      const [root, edited, choice, switches] = await Promise.all([
        dates().eq("id", eventId).maybeSingle(),
        fetchAll<Event, unknown>((from, to) => dates().eq("series_id", eventId).order("id").range(from, to)),
        client
          .from("event_answer_choices")
          .select("choice")
          .eq("org_id", viewer.orgId)
          .eq("event_id", eventId)
          .eq("profile_id", viewer.userId)
          .maybeSingle(),
        client.from("notification_choices").select("push_answers, email_answers").eq("profile_id", viewer.userId).maybeSingle(),
      ]);
      const error = root.error ?? edited.error ?? choice.error ?? switches.error;
      if (error || !root.data || !switches.data) {
        throw new ReadError(logError("Answer notices read failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "event_answer_choices" }), error ?? { code: "no_rows" });
      }
      const series = root.data as Event;
      if (!takesAnswers(series, (edited.data ?? []) as Event[], viewer.timeZone, new Date())) return null;
      const own = switches.data as { push_answers: boolean; email_answers: boolean };
      return {
        choice: (choice.data as { choice: AnswerChoice } | null)?.choice ?? DEFAULT_ANSWER_CHOICE,
        push: own.push_answers,
        email: own.email_answers,
        repeats: !!series.recurrence_frequency,
      };
    },

    async saveAnswerChoice(_viewer, eventId, choice) {
      const { error } = await client.rpc("event_answer_choice_set", { _event_id: eventId, _choice: choice });
      if (!error) return { ok: true };
      logError("Answer notices save failed", error, { route: ROUTE, step: "event_answer_choice_set", ids: { event: eventId } });
      return { ok: false, message: ANSWER_NOTICES_FAILED };
    },
  };
}
