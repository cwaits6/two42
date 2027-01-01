/**
 * One person's own data, for their download. Every read is on the service
 * client because memberships and RSVPs outlive the group access that RLS would
 * need to read them, and because an anonymous prayer request is recognised as
 * theirs only by recomputing its author hash over the church's hashed rows,
 * which under a wrong author key matches none of them; a hidden-name comment
 * the same way. Only the person's own comments are included, not others' on
 * their requests or announcements. Each chain filters on the org and on this person,
 * their current address, or the household on their own profile row. Only unclaimed
 * household entries name anyone else, with their details, since nothing records
 * who typed them.
 * Nothing else selected does: no co-attendees of a serving date, no one else's
 * RSVPs, no one who prayed for a request, and neither who sent a message about
 * an event nor who else got it, and for an item of an event's list never who else
 * signed up. What a group wrote, such as an event's title or its own name, is
 * included only for a group they are in now.
 * The notes they sent as a host and their family links come from functions that answer
 * only the signed-in person, so those are read as them. A family link or
 * request names the other person.
 */
import type { PostgrestError } from "@supabase/supabase-js";
import { NOTICE_COLUMNS } from "@/lib/notifications/choices";
import { displayName } from "@/lib/names";
import { decryptBody } from "@/lib/prayer/crypto";
import { hashedCommentsOf, type HashedCommentRow } from "@/lib/prayer/commentThread";
import { hashedRequestsOf } from "@/lib/prayer/hashedRequests";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import type { Tables } from "@/lib/supabase/database.types";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { rowsOf } from "./rows";

type PrayerRow = Pick<
  Tables<"prayer_requests">,
  "id" | "group_id" | "body" | "body_ciphertext" | "author_hash" | "is_anonymous" | "is_answered" | "created_at"
> & { groups: { name: string } | null };

type EventEmbed = { group_id: string; title: string };
type EventMessageRow = { body: string; sent_for: string; created_at: string; events: EventEmbed | null };
type QuestionEmbed = { prompt: string; events: EventEmbed | null };
type OthersChoiceEmbed = {
  people: number;
  event_question_choices: { label: string; event_questions: { prompt: string } | null } | null;
};

/** An item of an event's list, with the dates a host changed on their own. */
type ItemEmbed = {
  name: string;
  added_by: string | null;
  events: EventEmbed | null;
  event_item_dates: { occurrence_date: string; name: string | null }[] | null;
};
type ItemSignUpRow = { group_id: string; occurrence_date: string; note: string | null; created_at: string; event_items: ItemEmbed | null };

const ITEM_SIGN_UP_COLUMNS =
  "group_id, occurrence_date, note, created_at, event_items(name, added_by, events(group_id, title), event_item_dates(occurrence_date, name))";

type AnnouncementEmbed = { group_id: string; title: string; groups: { name: string } | null };

const PROFILE_COLUMNS =
  "first_name, last_name, preferred_name, title, suffix, gender, email, phone, phone_mobile, phone_home, phone_work, " +
  "address_line1, address_line2, city, state, postal_code, birth_month, birth_day, birth_year, " +
  "anniversary, occupation, employer, phonetic_first_name, phonetic_last_name, work_email, website_url, " +
  "website_kind, social_profiles, bio, relationship, role, is_unlisted, hide_email, " +
  "email_announcements, email_group_announcements, email_supper_club";

const HOUSEHOLD_COLUMNS =
  "family_name, address_line1, address_line2, city, state, postal_code, phone_home, " +
  "anniversary_month, anniversary_day, anniversary_year";

const HOUSEHOLD_ENTRY_COLUMNS =
  "first_name, last_name, preferred_name, relationship, birth_month, birth_day, birth_year, graduation_year, is_class_member";

export const MESSAGES_NOTE =
  "two42 can't read your messages: they are encrypted on the phones in each conversation, so this file " +
  "lists only the conversations you're in and the phones you use for Messages. To keep a copy of what was " +
  "said, open the iPhone app and go to Settings, then Messages, then Export my messages.";

const FAR_YEARS = 14;
const STAND_IN_YEARS = 28;

/**
 * The day an answer is for. One that stayed behind when its event moved is kept under a stand-in day, whole
 * steps of 28 years away; no real one is that far from today.
 */
export function realDay(day: string, today: Date = new Date()): string {
  const rest = day.slice(4);
  let year = Number(day.slice(0, 4));
  while (year - today.getFullYear() > FAR_YEARS) year -= STAND_IN_YEARS;
  while (today.getFullYear() - year > FAR_YEARS) year += STAND_IN_YEARS;
  return `${year}${rest}`;
}

/** `rows` under the day each is for. */
const onRealDays = <T extends { occurrence_date: string }>(rows: T[]): T[] =>
  rows.map((row) => ({ ...row, occurrence_date: realDay(row.occurrence_date) }));

/**
 * The signed-in person's own data. Null when they have no profile in this org. Throws on any failed read, never a partial file.
 */
export async function buildAccountExport(orgId: string, personId: string) {
  const keys = loadPrayerKeys();
  if (!keys) throw new Error("prayer keys are not configured");
  const service = await createServiceClient();
  const asThemself = await createClient();

  const [profile] = rowsOf<Record<string, unknown> & { family_id: string | null; email: string | null }>(
    await service
      .from("profiles")
      .select(`${PROFILE_COLUMNS}, family_id`)
      .eq("id", personId)
      .eq("org_id", orgId),
    "profile",
  );
  if (!profile) return null;
  const { family_id: familyId, ...ownProfile } = profile;
  // profiles.created_at holds no date any more; the file keeps the key.
  const [dates] = rowsOf<{ profile_created_at: string }>(
    await service.from("account_dates").select("profile_created_at").eq("org_id", orgId).eq("profile_id", personId),
    "account dates",
  );

  const [groups, teams, rsvps, serving, namedPrayers, hashedPrayers, namedComments, hiddenComments, funds, feedback, households, entries, groupRequests, accessRequests, supperParties, supperReplies, announcementComments, announcementReactions, conversations, phones, headCounts, eventNotes, shortAnswers, choiceAnswers, foodNeeds, everyAnswers, everyCounts, everyNotes, everyShorts, everyChoices, everyFood, removals, notices, answerChoices, sentNotes, hostMessages, gotMessages, itemSignUps, householdItemSignUps, itemsAdded, teamRequests, familyLinks] = await Promise.all([
    // Paged: a membership cut off at the row cap would read as a group they left.
    fetchAll((from, to) =>
      service
        .from("group_members")
        .select("group_id, role, joined_at, groups(name), group_member_since(since_year, since_month, since_day)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("group_id")
        .range(from, to),
    ),
    service
      .from("team_members")
      .select("is_leader, assigned_at, teams(group_id, name)")
      .eq("org_id", orgId)
      .eq("profile_id", personId),
    // Paged: an answer for every date of an event holds up to 500 of these.
    fetchAll((from, to) =>
      service
        .from("rsvps")
        .select("status, occurrence_date, waiting_order, from_series, created_at, events(group_id, title, start_time)")
        .eq("org_id", orgId)
        .eq("user_id", personId)
        .order("id")
        .range(from, to),
    ),
    service
      .from("serving_signup_attendees")
      .select("serving_signups(service_date, teams(group_id, name))")
      .eq("org_id", orgId)
      .eq("profile_id", personId),
    // All columns: the app deploys before the migration that adds the sealed
    // columns, and naming one that is missing fails the read.
    service
      .from("prayer_requests")
      .select("*, groups(name)")
      .eq("org_id", orgId)
      .eq("author_id", personId),
    hashedRequestsOf<PrayerRow>(service, orgId, personId, keys, "*, groups(name)"),
    fetchAll<HashedCommentRow, PostgrestError>((from, to) =>
      service
        .from("prayer_comments")
        .select(
          "id, request_id, body_ciphertext, only_asker, hide_name, writer_id, writer_hash, created_at, prayer_requests(group_id, groups(name))",
        )
        .eq("org_id", orgId)
        .eq("writer_id", personId)
        .order("id")
        .range(from, to)
        .returns<HashedCommentRow[]>(),
    ),
    hashedCommentsOf(service, orgId, personId, keys),
    service
      .from("giving_funds")
      .select("group_id, name, description, is_active, retire_on, groups(name), giving_fund_methods(method, custom_handle)")
      .eq("org_id", orgId)
      .eq("steward_id", personId)
      .order("name"),
    service
      .from("feedback")
      .select("type, message, created_at")
      .eq("org_id", orgId)
      .eq("profile_id", personId)
      .order("created_at", { ascending: false }),
    familyId
      ? service.from("family_units").select(HOUSEHOLD_COLUMNS).eq("id", familyId).eq("org_id", orgId)
      : { data: [], error: null },
    familyId
      ? service
          .from("family_members")
          .select(HOUSEHOLD_ENTRY_COLUMNS)
          .eq("org_id", orgId)
          .eq("family_id", familyId)
          .or(`claimed_profile_id.is.null,claimed_profile_id.eq.${personId}`)
      : { data: [], error: null },
    service
      .from("group_requests")
      .select("name, description, status, created_at")
      .eq("org_id", orgId)
      .eq("requested_by", personId)
      .order("created_at", { ascending: false }),
    // Their current address only. A request at an address they have left may be
    // someone else's, and nothing records whose.
    profile.email
      ? service
          .from("access_requests")
          .select("message, status, created_at")
          .eq("org_id", orgId)
          .ilike("email", profile.email.replace(/[\\%_]/g, "\\$&"))
          .not("message", "is", null)
          .order("created_at", { ascending: false })
      : { data: [], error: null },
    // Their own party's answers; a partner's name is theirs, not this person's.
    fetchAll((from, to) =>
      service
        .from("supper_party_members")
        .select(
          "supper_parties(group_id, status, can_host, seats, kids_welcome, access_notes, pets, supper_rotations(title), supper_party_addresses(address_line1, address_line2, city, state, postal_code), supper_party_notes(food_notes))",
        )
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("party_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("supper_replies")
        .select("status, updated_at, suppers(group_id, starts_at)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("supper_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("announcement_comments")
        .select("body, created_at, edited_at, announcements(group_id, title, groups(name))")
        .eq("org_id", orgId)
        .eq("author_id", personId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("announcement_reactions")
        .select("emoji, created_at, announcements(group_id, title, groups(name))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    // Only what the server holds about Messages: which conversations and when.
    // What was said is encrypted for the phones in each one, so none of it is here.
    fetchAll((from, to) =>
      service
        .from("conversation_members")
        .select("joined_at, left_at, conversations(kind, group_id, groups(name), teams(group_id, name), events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("conversation_id")
        .range(from, to),
    ),
    service
      .from("devices")
      .select("created_at, last_seen_at")
      .eq("org_id", orgId)
      .eq("profile_id", personId)
      .order("created_at"),
    // Others coming and childcare are one set per household for each date, so
    // the household's sets are this person's too.
    fetchAll((from, to) =>
      service
        .from("event_answer_counts")
        .select(
          "occurrence_date, others_adults, others_kids, childcare_kids, events(group_id, title), event_others_choices(people, event_question_choices(label, event_questions(prompt)))",
        )
        .eq("org_id", orgId)
        .or(familyId ? `profile_id.eq.${personId},family_id.eq.${familyId}` : `profile_id.eq.${personId}`)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_answer_notes")
        .select("occurrence_date, note, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_short_answers")
        .select("occurrence_date, answer, event_questions(prompt, events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_choice_answers")
        .select("occurrence_date, event_question_choices(label), event_questions(prompt, events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_answer_food_needs")
        .select("occurrence_date, food_needs, rsvps(events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .not("food_needs", "is", null)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_answers")
        .select("status, created_at, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("event_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_counts")
        .select(
          "others_adults, others_kids, childcare_kids, events(group_id, title), event_series_others_choices(people, event_question_choices(label, event_questions(prompt)))",
        )
        .eq("org_id", orgId)
        .or(familyId ? `profile_id.eq.${personId},family_id.eq.${familyId}` : `profile_id.eq.${personId}`)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_notes")
        .select("note, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("event_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_short_answers")
        .select("answer, event_questions(prompt, events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("question_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_choice_answers")
        .select("event_question_choices(label), event_questions(prompt, events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("question_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_series_food_needs")
        .select("food_needs, event_series_answers(events(group_id, title))")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .not("food_needs", "is", null)
        .order("event_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_removals")
        .select("occurrence_date, created_at, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    service.from("notification_choices").select(NOTICE_COLUMNS).eq("org_id", orgId).eq("profile_id", personId),
    fetchAll((from, to) =>
      service
        .from("event_answer_choices")
        .select("choice, updated_at, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("event_id")
        .range(from, to),
    ),
    fetchAll((from, to) => asThemself.rpc("my_event_notes").order("told_at").range(from, to)),
    fetchAll((from, to) =>
      service
        .from("event_messages")
        .select("body, choice, people, sent_for, created_at, events!event_messages_event_fkey(group_id, title)")
        .eq("org_id", orgId)
        .eq("sender_id", personId)
        .order("id")
        .range(from, to),
    ),
    // Only the ones that reached them, as on the event page.
    fetchAll((from, to) =>
      service
        .from("event_message_readers")
        .select("event_messages(body, sent_for, created_at, events!event_messages_event_fkey(group_id, title))")
        .eq("org_id", orgId)
        .eq("reader_id", personId)
        .in("state", ["pushing", "pushed", "unconfirmed", "emailed", "queued"])
        .order("message_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      service
        .from("event_item_signups")
        .select(ITEM_SIGN_UP_COLUMNS)
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("id")
        .range(from, to),
    ),
    // Their household's; which of them they can change is decided below, by their groups.
    familyId
      ? fetchAll((from, to) =>
          service
            .from("event_item_signups")
            .select(ITEM_SIGN_UP_COLUMNS)
            .eq("org_id", orgId)
            .eq("family_id", familyId)
            .order("id")
            .range(from, to),
        )
      : { data: [], error: null },
    fetchAll((from, to) =>
      service
        .from("event_items")
        .select("name, needed, occurrence_date, created_at, events(group_id, title)")
        .eq("org_id", orgId)
        .eq("added_by", personId)
        .order("id")
        .range(from, to),
    ),
    // Never who answered: the person who asked is not told.
    fetchAll((from, to) =>
      service
        .from("team_join_requests")
        .select("status, created_at, answered_at, teams(group_id, name)")
        .eq("org_id", orgId)
        .eq("profile_id", personId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    // As them: it says "declined" only to the person who declined, and leaves out a request a block holds.
    asThemself.rpc("family_links_export"),
  ]);

  const named = (row: { name?: string } | null | undefined) => row?.name ?? null;
  const memberships = rowsOf<{
    group_id: string;
    role: string;
    joined_at: string;
    groups: { name: string } | null;
    // An array: the key back to the membership is wider than what makes a row unique, so the embed reads as one-to-many.
    group_member_since: { since_year: number | null; since_month: number | null; since_day: number | null }[] | null;
  }>(groups, "groups");
  // A person's entries outlive their membership, but a title or a name is the
  // group's content: once they leave, only their own words, answers and dates
  // go in the file. A row with no group to check counts as a group they left.
  const currentGroups = new Set(memberships.map((g) => g.group_id));
  const inCurrentGroup = (row: { group_id?: string } | null | undefined): boolean =>
    typeof row?.group_id === "string" && currentGroups.has(row.group_id);
  const announcementOf = (a: AnnouncementEmbed | null) =>
    inCurrentGroup(a) && a
      ? { group: named(a.groups), announcement: a.title }
      : { group: null, announcement: null };
  const eventOf = (e: EventEmbed | null | undefined) => (e && inCurrentGroup(e) ? e.title : null);
  const othersChoicesOf = (event: EventEmbed | null, choices: OthersChoiceEmbed[]) =>
    choices.map((o) => ({
      question: inCurrentGroup(event) ? (o.event_question_choices?.event_questions?.prompt ?? null) : null,
      choice: inCurrentGroup(event) ? (o.event_question_choices?.label ?? null) : null,
      people: o.people,
    }));
  const byDate = (a: { occurrence_date: string }, b: { occurrence_date: string }) =>
    a.occurrence_date.localeCompare(b.occurrence_date);
  // The name the date shows: a host may have changed an every-date item for one date only.
  // It is the group's unless they added the item themselves.
  const itemSignUpOf = (s: ItemSignUpRow) => {
    const item = s.event_items;
    const own = item?.event_item_dates?.find((d) => d.occurrence_date === s.occurrence_date)?.name;
    const shown = inCurrentGroup(item?.events) || item?.added_by === personId;
    return {
      event: eventOf(item?.events),
      date: realDay(s.occurrence_date),
      item: shown ? (own ?? item?.name ?? null) : null,
      note: s.note,
      signed_up_at: s.created_at,
    };
  };
  // A choice's words are the group's, unlike a short answer's.
  const questionAnswers = [
    ...rowsOf<{ occurrence_date: string; answer: string; event_questions: QuestionEmbed | null }>(
      shortAnswers,
      "short answers",
    ),
    ...rowsOf<{
      occurrence_date: string;
      event_question_choices: { label: string } | null;
      event_questions: QuestionEmbed | null;
    }>(choiceAnswers, "choice answers").map(({ event_question_choices: choice, ...row }) => ({
      ...row,
      answer: eventOf(row.event_questions?.events) === null ? null : (choice?.label ?? null),
    })),
  ];
  const prayers = [
    ...rowsOf<PrayerRow>(namedPrayers, "prayer requests"),
    ...rowsOf<PrayerRow>(hashedPrayers, "anonymous prayer requests"),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const comments = [
    ...rowsOf<HashedCommentRow>(namedComments, "prayer comments"),
    ...rowsOf<HashedCommentRow>(hiddenComments, "hidden-name prayer comments"),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return {
    profile: { ...ownProfile, created_at: dates?.profile_created_at ?? null } as typeof ownProfile,
    notification_choices: rowsOf<Record<string, boolean>>(notices, "notification choices")[0] ?? null,
    household: rowsOf<Record<string, unknown>>(households, "household")[0] ?? null,
    household_entries: rowsOf<Record<string, unknown>>(entries, "household entries"),
    groups: memberships.map((g) => {
      const since = g.group_member_since?.[0];
      return {
        group: named(g.groups),
        role: g.role,
        joined_at: g.joined_at,
        // Null for no date, which is also what a cleared one is.
        member_since:
          since && since.since_year !== null && since.since_month !== null
            ? { year: since.since_year, month: since.since_month, day: since.since_day }
            : null,
      };
    }),
    teams: rowsOf<{ is_leader: boolean; assigned_at: string; teams: { group_id: string; name: string } | null }>(
      teams,
      "teams",
    ).map((t) => ({
      team: inCurrentGroup(t.teams) ? named(t.teams) : null,
      is_team_lead: t.is_leader,
      joined_at: t.assigned_at,
    })),
    rsvps: rowsOf<{
      status: string;
      occurrence_date: string;
      waiting_order: number | null;
      from_series: boolean;
      created_at: string;
      events: { group_id: string; title: string; start_time: string } | null;
    }>(rsvps, "rsvps").map((r) => ({
      event: inCurrentGroup(r.events) ? (r.events?.title ?? null) : null,
      event_starts_at: inCurrentGroup(r.events) ? (r.events?.start_time ?? null) : null,
      date: realDay(r.occurrence_date),
      status: r.status,
      on_waiting_list: r.waiting_order !== null,
      from_answer_for_every_date: r.from_series,
      answered_at: r.created_at,
    })),
    event_head_counts: onRealDays(rowsOf<{
      occurrence_date: string;
      others_adults: number;
      others_kids: number;
      childcare_kids: number;
      events: EventEmbed | null;
      event_others_choices: OthersChoiceEmbed[];
    }>(headCounts, "event head counts"))
      .sort(byDate)
      .map((c) => ({
        event: eventOf(c.events),
        date: c.occurrence_date,
        others_coming_adults: c.others_adults,
        others_coming_kids: c.others_kids,
        kids_needing_childcare: c.childcare_kids,
        others_coming_choices: othersChoicesOf(c.events, c.event_others_choices),
      })),
    event_notes: onRealDays(rowsOf<{ occurrence_date: string; note: string; events: EventEmbed | null }>(eventNotes, "event notes"))
      .sort(byDate)
      .map((n) => ({ event: eventOf(n.events), date: n.occurrence_date, note: n.note })),
    event_question_answers: onRealDays(questionAnswers).sort(byDate).map(({ event_questions: q, ...a }) => ({
      event: eventOf(q?.events),
      date: a.occurrence_date,
      question: inCurrentGroup(q?.events) ? (q?.prompt ?? null) : null,
      answer: a.answer,
    })),
    event_food_needs: onRealDays(
      rowsOf<{ occurrence_date: string; food_needs: string; rsvps: { events: EventEmbed | null } | null }>(foodNeeds, "event food needs"),
    )
      .sort(byDate)
      .map((f) => ({ event: eventOf(f.rsvps?.events), date: f.occurrence_date, food_needs: f.food_needs })),
    // What was said for every date of a repeating event, kept apart from the dates it fills.
    event_every_date_answers: rowsOf<{ status: string; created_at: string; events: EventEmbed | null }>(
      everyAnswers,
      "answers for every date",
    ).map((a) => ({ event: eventOf(a.events), status: a.status, answered_at: a.created_at })),
    event_every_date_head_counts: rowsOf<{
      others_adults: number;
      others_kids: number;
      childcare_kids: number;
      events: EventEmbed | null;
      event_series_others_choices: OthersChoiceEmbed[];
    }>(everyCounts, "head counts for every date").map((c) => ({
      event: eventOf(c.events),
      others_coming_adults: c.others_adults,
      others_coming_kids: c.others_kids,
      kids_needing_childcare: c.childcare_kids,
      others_coming_choices: othersChoicesOf(c.events, c.event_series_others_choices),
    })),
    event_every_date_notes: rowsOf<{ note: string; events: EventEmbed | null }>(everyNotes, "notes for every date").map((n) => ({
      event: eventOf(n.events),
      note: n.note,
    })),
    event_every_date_question_answers: [
      ...rowsOf<{ answer: string; event_questions: QuestionEmbed | null }>(everyShorts, "short answers for every date"),
      ...rowsOf<{ event_question_choices: { label: string } | null; event_questions: QuestionEmbed | null }>(
        everyChoices,
        "choice answers for every date",
      ).map(({ event_question_choices: choice, event_questions: q }) => ({
        event_questions: q,
        answer: eventOf(q?.events) === null ? null : (choice?.label ?? null),
      })),
    ].map(({ event_questions: q, answer }) => ({
      event: eventOf(q?.events),
      question: inCurrentGroup(q?.events) ? (q?.prompt ?? null) : null,
      answer,
    })),
    event_every_date_food_needs: rowsOf<{ food_needs: string; event_series_answers: { events: EventEmbed | null } | null }>(
      everyFood,
      "food needs for every date",
    ).map((f) => ({ event: eventOf(f.event_series_answers?.events), food_needs: f.food_needs })),
    cancelled_events_removed_from_calendar: rowsOf<{ occurrence_date: string | null; created_at: string; events: EventEmbed | null }>(
      removals,
      "removed cancelled events",
    ).map((r) => ({ event: eventOf(r.events), date: r.occurrence_date && realDay(r.occurrence_date), removed_at: r.created_at })),
    // A choice says nothing without its event, so one for a group they left is out.
    event_answer_notices: rowsOf<{ choice: string; updated_at: string; events: EventEmbed | null }>(
      answerChoices,
      "choices of when to be told about answers",
    )
      .filter((c) => inCurrentGroup(c.events))
      .map((c) => ({ event: eventOf(c.events), choice: c.choice, chosen_at: c.updated_at })),
    // What they wrote to the people told of an event they host.
    event_change_notes: rowsOf<{ event_title: string; action: string; occurrence_date: string | null; note: string; told_at: string }>(
      sentNotes,
      "notes sent as a host",
    ).map((n) => ({
      event: n.event_title,
      sent_with: n.action,
      date: n.occurrence_date && realDay(n.occurrence_date),
      note: n.note,
      sent_at: n.told_at,
    })),
    // What a host wrote is about the group's event, so one for a group they left is out.
    event_messages_sent: rowsOf<EventMessageRow & { choice: string; people: number | null }>(hostMessages, "messages sent about events")
      .filter((m) => inCurrentGroup(m.events))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((m) => ({
        event: eventOf(m.events),
        date: m.sent_for,
        sent_to: m.choice,
        people: m.people,
        message: m.body,
        sent_at: m.created_at,
      })),
    event_messages_received: rowsOf<{ event_messages: EventMessageRow | null }>(gotMessages, "messages from hosts")
      .flatMap(({ event_messages: m }) => (m && inCurrentGroup(m.events) ? [m] : []))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((m) => ({ event: eventOf(m.events), date: m.sent_for, message: m.body, sent_at: m.created_at })),
    event_item_sign_ups: rowsOf<ItemSignUpRow>(itemSignUps, "sign-ups on event lists").sort(byDate).map(itemSignUpOf),
    // Only where they can act for the household: in a group they are in, and not while pending.
    event_item_household_sign_ups: rowsOf<ItemSignUpRow>(householdItemSignUps, "household sign-ups on event lists")
      .filter((s) => profile.role !== "pending" && currentGroups.has(s.group_id))
      .sort(byDate)
      .map((s) => ({ ...itemSignUpOf(s), household: true })),
    // Their own words, so the name stays after they leave the group.
    event_items_added: rowsOf<{
      name: string;
      needed: number;
      occurrence_date: string | null;
      created_at: string;
      events: EventEmbed | null;
    }>(itemsAdded, "items added to event lists").map((i) => ({
      event: eventOf(i.events),
      // Null for an item on every date of a repeating event.
      date: i.occurrence_date && realDay(i.occurrence_date),
      item: i.name,
      number_needed: i.needed,
      added_at: i.created_at,
    })),
    supper_club_sign_ups: rowsOf<{
      supper_parties: {
        group_id: string;
        status: string;
        can_host: boolean;
        seats: number | null;
        kids_welcome: boolean | null;
        access_notes: string | null;
        pets: string | null;
        supper_rotations: { title: string } | null;
        // Arrays: their key to the party is (party_id, rotation_id, org_id),
        // which no unique constraint matches, so the embed is to-many.
        supper_party_addresses: Record<string, unknown>[];
        supper_party_notes: { food_notes: string }[];
      } | null;
    }>(supperParties, "Supper club sign-ups").map(({ supper_parties: p }) => ({
      rotation: inCurrentGroup(p) ? (p?.supper_rotations?.title ?? null) : null,
      status: p?.status ?? null,
      can_host: p?.can_host ?? null,
      seats: p?.seats ?? null,
      kids_welcome: p?.kids_welcome ?? null,
      access_notes: p?.access_notes ?? null,
      pets: p?.pets ?? null,
      address: p?.supper_party_addresses[0] ?? null,
      food_notes: p?.supper_party_notes[0]?.food_notes ?? null,
    })),
    supper_club_replies: rowsOf<{ status: string; updated_at: string; suppers: { group_id: string; starts_at: string } | null }>(
      supperReplies,
      "Supper club replies",
    ).map((r) => ({ supper_starts_at: inCurrentGroup(r.suppers) ? (r.suppers?.starts_at ?? null) : null, status: r.status, answered_at: r.updated_at })),
    serving_turns: rowsOf<{
      serving_signups: { service_date: string; teams: { group_id: string; name: string } | null } | null;
    }>(serving, "serving turns").map((s) => ({
      team: inCurrentGroup(s.serving_signups?.teams) ? named(s.serving_signups?.teams) : null,
      date: s.serving_signups?.service_date ?? null,
    })),
    prayer_requests: prayers.map((p) => ({
      group: inCurrentGroup(p) ? named(p.groups) : null,
      body: p.body_ciphertext ? decryptBody(keys, orgId, p.id, p.body_ciphertext) : p.body,
      anonymous: p.is_anonymous,
      answered: p.is_answered,
      posted_at: p.created_at,
    })),
    prayer_comments: comments.map((c) => ({
      group: inCurrentGroup(c.prayer_requests) ? named(c.prayer_requests?.groups) : null,
      body: decryptBody(keys, orgId, c.id, c.body_ciphertext),
      only_the_person_who_asked: c.only_asker,
      name_hidden: c.hide_name,
      posted_at: c.created_at,
    })),
    announcement_comments: rowsOf<{
      body: string;
      created_at: string;
      edited_at: string | null;
      announcements: AnnouncementEmbed | null;
    }>(announcementComments, "announcement comments")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((c) => ({
        ...announcementOf(c.announcements),
        body: c.body,
        posted_at: c.created_at,
        edited_at: c.edited_at,
      })),
    announcement_reactions: rowsOf<{
      emoji: string;
      created_at: string;
      announcements: AnnouncementEmbed | null;
    }>(announcementReactions, "announcement reactions")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...announcementOf(r.announcements),
        emoji: r.emoji,
        reacted_at: r.created_at,
      })),
    funds_you_receive: rowsOf<{
      group_id: string;
      name: string;
      description: string | null;
      is_active: boolean;
      retire_on: string | null;
      groups: { name: string } | null;
      giving_fund_methods: { method: string; custom_handle: string }[] | null;
    }>(funds, "funds").map((f) => ({
      fund: inCurrentGroup(f) ? f.name : null,
      group: inCurrentGroup(f) ? named(f.groups) : null,
      description: inCurrentGroup(f) ? f.description : null,
      active: f.is_active,
      retire_on: f.retire_on,
      payment_methods: (f.giving_fund_methods ?? []).map((m) => ({
        method: m.method,
        handle: m.custom_handle,
      })),
    })),
    feedback: rowsOf<{ type: string; message: string; created_at: string }>(feedback, "feedback").map((f) => ({
      type: f.type,
      message: f.message,
      sent_at: f.created_at,
    })),
    group_requests: rowsOf<{ name: string; description: string | null; status: string; created_at: string }>(
      groupRequests,
      "group requests",
    ).map((r) => ({ name: r.name, description: r.description, status: r.status, requested_at: r.created_at })),
    team_requests: rowsOf<{
      status: string;
      created_at: string;
      answered_at: string | null;
      teams: { group_id: string; name: string } | null;
    }>(teamRequests, "requests to join a team").map((r) => ({
      team: inCurrentGroup(r.teams) ? named(r.teams) : null,
      asked_at: r.created_at,
      answer: r.status === "pending" ? null : r.status,
      answered_at: r.answered_at,
    })),
    family: rowsOf<{
      kind: string;
      person_is: string;
      first_name: string | null;
      last_name: string | null;
      preferred_name: string | null;
      suffix: string | null;
      status: string;
      created_at: string;
    }>(familyLinks, "family links").map((f) => ({
      name: displayName(f),
      they_are_your: f.person_is,
      asked_by: f.kind === "sent" ? "you" : f.kind === "got" ? "them" : null,
      status: f.status,
      since: f.created_at,
    })),
    messages: {
      note: MESSAGES_NOTE,
      conversations: rowsOf<{
        joined_at: string;
        left_at: string | null;
        conversations: {
          kind: string;
          group_id: string | null;
          groups: { name: string } | null;
          teams: { group_id: string; name: string } | null;
          events: EventEmbed | null;
        } | null;
      }>(conversations, "Messages conversations")
        .sort((a, b) => b.joined_at.localeCompare(a.joined_at))
        .map(({ conversations: c, joined_at, left_at }) => ({
          kind: c?.kind ?? null,
          group: c?.kind === "group" && inCurrentGroup({ group_id: c.group_id ?? undefined }) ? named(c.groups) : null,
          team: c?.kind === "team" && inCurrentGroup(c.teams) ? named(c.teams) : null,
          event: c?.kind === "event" ? eventOf(c.events) : null,
          joined_at,
          left_at,
        })),
      phones: rowsOf<{ created_at: string; last_seen_at: string }>(phones, "Messages phones").map((d) => ({
        added_at: d.created_at,
        last_seen_at: d.last_seen_at,
      })),
    },
    access_requests: rowsOf<{ message: string; status: string; created_at: string }>(
      accessRequests,
      "access requests",
    ).map((r) => ({ message: r.message, status: r.status, sent_at: r.created_at })),
  };
}
