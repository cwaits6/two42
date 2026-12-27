import { idChunks } from "@/lib/directory/groupDirectoryRead";
import type { HostDetails } from "@/lib/events/answerDetails";
import { attendeeLists, type AttendeePerson } from "@/lib/events/attendees";
import { isCancelledDate } from "@/lib/events/cancelled";
import { byLastName } from "@/lib/events/coHosts";
import { everyDateStatuses } from "@/lib/events/everyDate";
import { getEveryDateSaved } from "@/lib/events/everyDateReads";
import type { CountsRow } from "@/lib/events/headCounts";
import { answersForDate, namedOutsideGroup } from "@/lib/events/hostLists";
import { getEventItems } from "@/lib/events/itemsRead";
import { QUESTION_COLUMNS, questionsFrom, type QuestionRow } from "@/lib/events/questions";
import { REPLY_COLUMNS, repliesForDate, replyDateFilter, replyKey, replyOpen } from "@/lib/events/replies";
import { shownDate } from "@/lib/events/shownDate";
import { waitingList } from "@/lib/events/spots";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import type { Event } from "@/lib/types";
import { householdLabels, listingOf, sharedNameIds, type HostRead, type Listing } from "./list";

/** What both lists are made from: `labels` names each household once, so the file and the paper agree. */
export interface AttendeeListRead {
  read: HostRead;
  listing: Listing;
  labels: Map<string, string>;
}

const NONE = { data: [] as never[], error: null };

/**
 * One date of an event as its page shows it to a host, read now with the signed-in person's own
 * client, so row security decides what is in it. `orgId` is their own church and `event` a row they
 * read themselves. "gone" when the event has no such date or takes no RSVPs any more. Any part that
 * can't be read is "failed": a list with people missing would look complete.
 */
export async function readAttendeeList({
  orgId,
  event,
  date,
  viewerId,
  now = new Date(),
}: {
  orgId: string;
  event: Event;
  date: string;
  viewerId: string;
  now?: Date;
}): Promise<AttendeeListRead | "gone" | "failed"> {
  const supabase = await createClient();
  /** Whether any of these reads failed, each one logged. */
  const failed = (reads: Record<string, { error: unknown }>): boolean => {
    const broken = Object.entries(reads).filter(([, { error }]) => error);
    for (const [step, { error }] of broken) {
      logError("Attendee list read failed", error, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step, ids: { event: event.id } });
    }
    return broken.length > 0;
  };

  /** Rows by id, a hundred at a time. */
  const byIds = async <T>(
    ids: readonly string[],
    read: (part: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
  ): Promise<{ data: T[]; error: unknown }> => {
    const parts = await Promise.all(idChunks([...ids]).map(read));
    return { data: parts.flatMap((part) => part.data ?? []), error: parts.find((part) => part.error)?.error ?? null };
  };

  const isSeries = !!event.recurrence_frequency && !event.series_id;
  const [orgRead, groupRead, datedRead, seriesRead] = await Promise.all([
    // Not getOrgTimeZone(), which falls back to a default zone and would print a wrong time.
    supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle(),
    supabase.from("groups").select("name").eq("id", event.group_id).eq("org_id", orgId).maybeSingle(),
    isSeries
      ? fetchAll((from, to) =>
          supabase
            .from("events")
            .select("*")
            .eq("series_id", event.id)
            .eq("group_id", event.group_id)
            .eq("org_id", orgId)
            .order("is_cancelled")
            .order("date_cancelled_at", { nullsFirst: false })
            .order("created_at")
            .order("id")
            .range(from, to),
        )
      : NONE,
    event.series_id
      ? supabase
          .from("events")
          .select("*")
          .eq("id", event.series_id)
          .eq("group_id", event.group_id)
          .eq("org_id", orgId)
          .maybeSingle()
      : { data: event, error: null },
  ]);
  if (failed({ organizations: orgRead, groups: groupRead, edited_dates: datedRead, series: seriesRead })) return "failed";
  if (!orgRead.data || !groupRead.data || !seriesRead.data) {
    logError("Attendee list read failed", { code: "no_rows" }, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step: "event_place", ids: { event: event.id } });
    return "failed";
  }
  const timeZone = orgRead.data.timezone;
  // What a Going answer is asked for lives on the series; a date's own row holds none of it.
  const settings = seriesRead.data as Event;

  const shown = shownDate(event, (datedRead.data ?? []) as Event[], date, timeZone);
  if (!shown || !shown.row.is_rsvp_enabled) return "gone";
  const { row, start, end } = shown;
  const isCancelled = isCancelledDate(shown.state);
  const key = replyKey({ ...row, start_time: start }, timeZone);
  const asked = { _event_id: key.eventId, _occurrence_date: key.date };

  // The page counts the viewer's household by its answer for every date only while the date takes answers.
  const countsEveryDate =
    !isCancelled &&
    replyOpen(now, start, end) &&
    !!settings.recurrence_frequency &&
    settings.is_rsvp_enabled &&
    !row.event_cancelled_at &&
    settings.spot_limit == null;

  const [replies, people, counts, questions, notes, shorts, choices, foodNeeds, others, household, everyDate, items] =
    await Promise.all([
      fetchAll((from, to) =>
        supabase.from("rsvps").select(REPLY_COLUMNS).eq("org_id", orgId).or(replyDateFilter(key)).order("id").range(from, to),
      ),
      fetchAll((from, to) => supabase.rpc("event_group_people", { _event_id: row.id }).order("id").range(from, to)),
      settings.ask_head_counts
        ? fetchAll((from, to) =>
            supabase.rpc("event_attendee_counts", asked).order("family_id").order("profile_id").range(from, to),
          )
        : NONE,
      supabase
        .from("event_questions")
        .select(QUESTION_COLUMNS)
        .eq("event_id", key.eventId)
        .eq("org_id", orgId)
        .order("position"),
      fetchAll((from, to) =>
        supabase
          .from("event_answer_notes")
          .select("profile_id, note")
          .eq("event_id", key.eventId)
          .eq("occurrence_date", key.date)
          .eq("org_id", orgId)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        supabase
          .from("event_short_answers")
          .select("profile_id, question_id, answer")
          .eq("event_id", key.eventId)
          .eq("occurrence_date", key.date)
          .eq("org_id", orgId)
          .order("id")
          .range(from, to),
      ),
      fetchAll((from, to) =>
        supabase
          .from("event_choice_answers")
          .select("profile_id, question_id, choice_id")
          .eq("event_id", key.eventId)
          .eq("occurrence_date", key.date)
          .eq("org_id", orgId)
          .order("id")
          .range(from, to),
      ),
      settings.ask_food_needs
        ? fetchAll<HostDetails["foodNeeds"][number], { code: string }>((from, to) =>
            supabase.rpc("event_food_needs", asked).order("profile_id").range(from, to),
          )
        : NONE,
      settings.ask_head_counts
        ? fetchAll<HostDetails["others"][number], { code: string }>((from, to) =>
            supabase
              .rpc("event_attendee_choices", asked)
              .order("family_id")
              .order("profile_id")
              .order("choice_id")
              .range(from, to),
          )
        : NONE,
      countsEveryDate ? supabase.rpc("my_household_profile_ids", { _group_id: event.group_id }) : NONE,
      countsEveryDate ? getEveryDateSaved(key.eventId, viewerId) : undefined,
      getEventItems(key.eventId, key.date),
    ]);
  if (
    failed({
      rsvps: replies,
      event_group_people: people,
      event_attendee_counts: counts,
      event_questions: questions,
      event_answer_notes: notes,
      event_short_answers: shorts,
      event_choice_answers: choices,
      event_food_needs: foodNeeds,
      event_attendee_choices: others,
      my_household_profile_ids: household,
    })
  ) {
    return "failed";
  }
  // Both reads log their own failure. A host always has an item list to read, so none is a failure too.
  if (everyDate === null || items === "failed" || !items) return "failed";

  const forDate = repliesForDate(replies.data ?? [], key);
  const answers = answersForDate(
    forDate,
    key,
    household.data ?? [],
    everyDate && everyDateStatuses(everyDate.answers, key.eventId),
  );
  const group = (people.data ?? []) as AttendeePerson[];
  const details: HostDetails = {
    notes: notes.data ?? [],
    shortAnswers: shorts.data ?? [],
    choices: choices.data ?? [],
    foodNeeds: foodNeeds.data ?? [],
    totals: [],
    others: others.data ?? [],
  };

  // Someone outside the group is named only when the viewer can read their profile.
  const inGroup = new Set(group.map((p) => p.id));
  const outsideIds = new Set([
    ...forDate.keys(),
    ...[...details.notes, ...details.shortAnswers].map((said) => said.profile_id),
    ...items.signups.flatMap((signUp) => (signUp.profile_id ? [signUp.profile_id] : [])),
  ]);
  const outside = await byIds(
    [...outsideIds].filter((id) => !inGroup.has(id)),
    (part) =>
      supabase
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, avatar_url, family_id, is_unlisted")
        .eq("org_id", orgId)
        .in("id", part),
  );
  if (failed({ profiles: outside })) return "failed";
  // In the order one read by id gives, which settles two people of the same name.
  const left = namedOutsideGroup(outside.data);
  const everyone = [...group, ...left];

  const read: HostRead = {
    title: row.title,
    start,
    end,
    isCancelled,
    timeZone,
    groupName: groupRead.data.name,
    lists: attendeeLists(answers, group, left),
    waiting: waitingList(forDate, [...everyone].sort(byLastName), (counts.data ?? []) as CountsRow[]),
    everyone,
    counts: (counts.data ?? []) as CountsRow[],
    settings,
    asks: { questions: questionsFrom((questions.data ?? []) as QuestionRow[]), foodNeeds: settings.ask_food_needs },
    details,
    items,
  };

  // The view leaves out a household whose people are all hidden. Its other columns hold birthdays and phones.
  const familyIds = new Set(everyone.flatMap((p) => (p.family_id ? [p.family_id] : [])));
  const names = await byIds([...familyIds], (part) =>
    supabase.from("families_directory_full").select("id, family_name").eq("org_id", orgId).in("id", part),
  );
  if (failed({ families_directory_full: names })) return "failed";
  const listing = listingOf(read, new Map(names.data.map((f) => [f.id as string, f.family_name as string])));

  const shared = sharedNameIds(listing.households);
  const relationships = await byIds(
    group.filter((p) => p.family_id && shared.has(p.family_id)).map((p) => p.id),
    (part) => supabase.from("profiles").select("id, relationship").eq("org_id", orgId).in("id", part),
  );
  if (failed({ relationships })) return "failed";

  return {
    read,
    listing,
    labels: householdLabels(listing, group, new Map(relationships.data.map((p) => [p.id, p.relationship]))),
  };
}
