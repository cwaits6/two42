import { DEFAULT_ANSWER_CHOICE, takesAnswers, type AnswerChoice, type AnswerNoticesState } from "@/lib/events/answerNotices";
import { eventRootId } from "@/lib/events/coHosts";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import type { Event } from "@/lib/types";

const DATE_COLUMNS = "start_time, end_time, series_occurrence_date, is_cancelled, is_rsvp_enabled";

/**
 * A host's own choice of when to be told about answers to an event; null when
 * the event has no answers to come. Null when it couldn't be read too: a guess
 * would show a choice they may not have made. Ask only for a host.
 */
export async function getAnswerNotices(
  event: { id: string; series_id: string | null },
  userId: string,
  timeZone: string,
): Promise<AnswerNoticesState | null> {
  const supabase = await createClient();
  const rootId = eventRootId(event);
  const [root, edited, choice, switches] = await Promise.all([
    supabase.from("events").select("*").eq("id", rootId).maybeSingle(),
    fetchAll((from, to) =>
      supabase.from("events").select(DATE_COLUMNS).eq("series_id", rootId).order("id").range(from, to),
    ),
    supabase.from("event_answer_choices").select("choice").eq("event_id", rootId).eq("profile_id", userId).maybeSingle(),
    supabase.from("notification_choices").select("push_answers, email_answers").eq("profile_id", userId).maybeSingle(),
  ]);
  const error = root.error ?? edited.error ?? choice.error ?? switches.error;
  if (error || !root.data || !switches.data) {
    logError("Failed to load when a host is told about answers", error ?? { code: "no_rows" }, { ids: { event: rootId } });
    return null;
  }
  const series = root.data as Event;
  if (!takesAnswers(series, edited.data ?? [], timeZone, new Date())) return null;
  return {
    choice: (choice.data?.choice as AnswerChoice | undefined) ?? DEFAULT_ANSWER_CHOICE,
    push: switches.data.push_answers,
    email: switches.data.email_answers,
    repeats: !!series.recurrence_frequency,
  };
}
