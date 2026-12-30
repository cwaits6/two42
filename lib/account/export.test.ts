import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorHash, encryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";
import { NOTICE_COLUMNS } from "@/lib/notifications/choices";
import { fakeService, type Tables } from "./fakeServiceTestHelpers";

const createServiceClient = vi.fn();
let sentNotes: { data: unknown[] | null; error: unknown };
let familyLinks: { data: unknown[] | null; error: unknown };
const rpc = vi.fn<(name: string) => unknown>((name) => {
  if (name === "family_links_export") return Promise.resolve(familyLinks);
  const range = async (from: number, to: number) => ({ ...sentNotes, data: sentNotes.data?.slice(from, to + 1) ?? null });
  return { order: () => ({ range }) };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc }),
  createServiceClient: () => createServiceClient(),
}));

let keys: PrayerKeys | null;
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => keys }));

const { buildAccountExport, realDay } = await import("./export");
const KEYS = testKeys();

const ORG = "org-1";
const OTHER_ORG = "org-2";

function sealed(id: string, author: string, text: string, created_at: string) {
  return {
    id,
    org_id: ORG,
    author_id: null,
    author_hash: authorHash(KEYS, ORG, id, author),
    body: null,
    body_ciphertext: encryptBody(KEYS, ORG, id, text),
    is_anonymous: true,
    is_answered: false,
    created_at,
    group_id: "g-grace",
    groups: { name: "Grace" },
  };
}

const PICNIC = { group_id: "g-grace", title: "Picnic" };
const OLD_PICNIC = { group_id: "g-left", title: "Old picnic" };

function setup() {
  const tables: Tables = {
    profiles: [
      { id: "ada", org_id: ORG, first_name: "Ada", email: "ada_o@example.test", family_id: "f1" },
      { id: "ben", org_id: ORG, first_name: "Ben", email: "ben@example.test", family_id: "f1" },
    ],
    account_dates: [
      { org_id: ORG, profile_id: "ada", profile_created_at: "2026-01-02T00:00:00Z" },
      { org_id: ORG, profile_id: "ben", profile_created_at: "2025-05-05T00:00:00Z" },
      { org_id: OTHER_ORG, profile_id: "ada", profile_created_at: "2024-04-04T00:00:00Z" },
    ],
    family_units: [{ id: "f1", org_id: ORG, family_name: "Okafor" }],
    family_members: [
      { id: "m1", org_id: ORG, family_id: "f1", first_name: "Ada", claimed_profile_id: "ada", avatar_url: "x" },
      { id: "m2", org_id: ORG, family_id: "f1", first_name: "Ben", claimed_profile_id: "ben" },
      { id: "m3", org_id: ORG, family_id: "f1", first_name: "Kid", claimed_profile_id: null },
    ],
    group_members: [
      { org_id: ORG, profile_id: "ada", group_id: "g-grace", role: "leader", joined_at: "t", groups: { name: "Grace" }, group_member_since: [{ since_year: 2015, since_month: 9, since_day: null }] },
      { org_id: ORG, profile_id: "ben", group_id: "g-bens", role: "member", joined_at: "t", groups: { name: "Bens" } },
    ],
    team_members: [
      { org_id: ORG, profile_id: "ada", is_leader: false, assigned_at: "t", teams: { group_id: "g-grace", name: "Set-up" } },
    ],
    rsvps: [
      { org_id: ORG, user_id: "ada", status: "yes", occurrence_date: "2026-11-08", waiting_order: null, from_series: false, created_at: "t", events: { group_id: "g-grace", title: "Picnic", start_time: "s" } },
      { org_id: ORG, user_id: "ada", status: "maybe", occurrence_date: "2026-11-15", waiting_order: null, from_series: false, created_at: "t", events: { group_id: "g-grace", title: "Picnic", start_time: "s" } },
      { org_id: ORG, user_id: "ben", status: "no", created_at: "t", events: { group_id: "g-grace", title: "Bens event", start_time: "s" } },
    ],
    event_answer_notes: [
      { id: "n1", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-15", note: "Bringing pie", events: { group_id: "g-left", title: "Old picnic" } },
      { id: "n2", org_id: ORG, profile_id: "ben", occurrence_date: "2026-11-08", note: "Bens note", events: { group_id: "g-grace", title: "Picnic" } },
      { id: "n3", org_id: OTHER_ORG, profile_id: "ada", occurrence_date: "2026-11-08", note: "Other church note", events: { group_id: "g-far", title: "Far" } },
    ],
    event_short_answers: [
      { id: "s1", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-08", answer: "Amazing Grace", event_questions: { prompt: "Favorite song", events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "s2", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-15", answer: "Hymn 12", event_questions: { prompt: "Old song", events: { group_id: "g-left", title: "Old picnic" } } },
      { id: "s3", org_id: ORG, profile_id: "ben", occurrence_date: "2026-11-08", answer: "Bens song", event_questions: { prompt: "Favorite song", events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "s4", org_id: OTHER_ORG, profile_id: "ada", occurrence_date: "2026-11-08", answer: "Other church song", event_questions: { prompt: "Far song", events: { group_id: "g-far", title: "Far" } } },
    ],
    event_choice_answers: [
      { id: "c1", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-08", event_question_choices: { label: "Chicken" }, event_questions: { prompt: "Meal", events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "c2", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-15", event_question_choices: { label: "Old choice" }, event_questions: { prompt: "Old meal", events: { group_id: "g-left", title: "Old picnic" } } },
      { id: "c3", org_id: ORG, profile_id: "ben", occurrence_date: "2026-11-08", event_question_choices: { label: "Bens choice" }, event_questions: { prompt: "Meal", events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "c4", org_id: OTHER_ORG, profile_id: "ada", occurrence_date: "2026-11-08", event_question_choices: { label: "Other church choice" }, event_questions: { prompt: "Far meal", events: { group_id: "g-far", title: "Far" } } },
    ],
    event_answer_food_needs: [
      { id: "f1", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-08", food_needs: "No nuts", rsvps: { events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "f2", org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-15", food_needs: null, rsvps: { events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "f3", org_id: ORG, profile_id: "ben", occurrence_date: "2026-11-08", food_needs: "Bens needs", rsvps: { events: { group_id: "g-grace", title: "Picnic" } } },
      { id: "f4", org_id: OTHER_ORG, profile_id: "ada", occurrence_date: "2026-11-08", food_needs: "Other church needs", rsvps: { events: { group_id: "g-far", title: "Far" } } },
    ],
    event_answer_counts: [
      { id: "h2", org_id: ORG, family_id: null, profile_id: "ada", occurrence_date: "2026-11-15", others_adults: 2, others_kids: 0, childcare_kids: 0, events: { group_id: "g-left", title: "Old picnic" }, event_others_choices: [{ people: 2, event_question_choices: { label: "Old choice", event_questions: { prompt: "Old meal" } } }] },
      { id: "h1", org_id: ORG, family_id: "f1", profile_id: null, occurrence_date: "2026-11-08", others_adults: 1, others_kids: 0, childcare_kids: 1, events: { group_id: "g-grace", title: "Picnic" }, event_others_choices: [{ people: 1, event_question_choices: { label: "Chicken", event_questions: { prompt: "Meal" } } }] },
      { id: "h3", org_id: ORG, family_id: "f-ben", profile_id: null, occurrence_date: "2026-12-01", others_adults: 9, others_kids: 0, childcare_kids: 0, events: { group_id: "g-grace", title: "Bens event" }, event_others_choices: [{ people: 9, event_question_choices: { label: "Bens choice", event_questions: { prompt: "Meal" } } }] },
      { id: "h4", org_id: OTHER_ORG, family_id: "f1", profile_id: null, occurrence_date: "2026-11-08", others_adults: 9, others_kids: 0, childcare_kids: 0, events: { group_id: "g-far", title: "Other church" }, event_others_choices: [{ people: 9, event_question_choices: { label: "Other church choice", event_questions: { prompt: "Meal" } } }] },
    ],
    event_series_answers: [
      { org_id: ORG, event_id: "e1", profile_id: "ada", status: "yes", created_at: "t", events: PICNIC },
      { org_id: ORG, event_id: "e2", profile_id: "ada", status: "no", created_at: "t", events: OLD_PICNIC },
      { org_id: ORG, event_id: "e1", profile_id: "ben", status: "Bens", created_at: "t", events: PICNIC },
      { org_id: OTHER_ORG, event_id: "e3", profile_id: "ada", status: "Other church", created_at: "t", events: PICNIC },
    ],
    event_series_counts: [
      { id: "h1", org_id: ORG, family_id: "f1", profile_id: null, others_adults: 1, others_kids: 2, childcare_kids: 1, events: PICNIC, event_series_others_choices: [{ people: 3, event_question_choices: { label: "Chicken", event_questions: { prompt: "Meal" } } }] },
      { id: "h2", org_id: ORG, family_id: "f-ben", profile_id: null, others_adults: 9, others_kids: 0, childcare_kids: 0, events: { group_id: "g-grace", title: "Bens event" }, event_series_others_choices: [] },
      { id: "h3", org_id: OTHER_ORG, family_id: "f1", profile_id: null, others_adults: 9, others_kids: 0, childcare_kids: 0, events: { group_id: "g-far", title: "Other church" }, event_series_others_choices: [] },
    ],
    event_series_notes: [
      { org_id: ORG, event_id: "e2", profile_id: "ada", note: "Always early", events: OLD_PICNIC },
      { org_id: ORG, event_id: "e1", profile_id: "ben", note: "Bens every note", events: PICNIC },
      { org_id: OTHER_ORG, event_id: "e3", profile_id: "ada", note: "Other church every note", events: PICNIC },
    ],
    event_series_short_answers: [
      { org_id: ORG, question_id: "q1", profile_id: "ada", answer: "Psalm 23", event_questions: { prompt: "Favorite psalm", events: PICNIC } },
      { org_id: ORG, question_id: "q1", profile_id: "ben", answer: "Bens psalm", event_questions: { prompt: "Favorite psalm", events: PICNIC } },
      { org_id: OTHER_ORG, question_id: "q2", profile_id: "ada", answer: "Other church psalm", event_questions: { prompt: "Favorite psalm", events: PICNIC } },
    ],
    event_series_choice_answers: [
      { org_id: ORG, question_id: "q3", profile_id: "ada", event_question_choices: { label: "Old choice" }, event_questions: { prompt: "Old meal", events: OLD_PICNIC } },
      { org_id: ORG, question_id: "q4", profile_id: "ben", event_question_choices: { label: "Bens choice" }, event_questions: { prompt: "Meal", events: PICNIC } },
      { org_id: OTHER_ORG, question_id: "q5", profile_id: "ada", event_question_choices: { label: "Other church choice" }, event_questions: { prompt: "Meal", events: PICNIC } },
    ],
    event_series_food_needs: [
      { org_id: ORG, event_id: "e1", profile_id: "ada", food_needs: "No eggs", event_series_answers: { events: PICNIC } },
      { org_id: ORG, event_id: "e2", profile_id: "ada", food_needs: null, event_series_answers: { events: OLD_PICNIC } },
      { org_id: ORG, event_id: "e1", profile_id: "ben", food_needs: "Bens every need", event_series_answers: { events: PICNIC } },
      { org_id: OTHER_ORG, event_id: "e3", profile_id: "ada", food_needs: "Other church every need", event_series_answers: { events: PICNIC } },
    ],
    event_removals: [
      { org_id: ORG, profile_id: "ada", occurrence_date: "2026-11-08", created_at: "t1", events: PICNIC },
      { org_id: ORG, profile_id: "ada", occurrence_date: null, created_at: "t2", events: OLD_PICNIC },
      { org_id: ORG, profile_id: "ben", occurrence_date: "2026-11-15", created_at: "t3", events: PICNIC },
      { org_id: OTHER_ORG, profile_id: "ada", occurrence_date: "2026-11-22", created_at: "t4", events: PICNIC },
    ],
    event_answer_choices: [
      { org_id: ORG, event_id: "e1", profile_id: "ada", choice: "each", updated_at: "t", events: PICNIC },
      { org_id: ORG, event_id: "e2", profile_id: "ada", choice: "off", updated_at: "t", events: OLD_PICNIC },
      { org_id: ORG, event_id: "e1", profile_id: "ben", choice: "Bens", updated_at: "t", events: PICNIC },
      { org_id: OTHER_ORG, event_id: "e3", profile_id: "ada", choice: "Other church", updated_at: "t", events: PICNIC },
    ],
    event_messages: [
      { id: "m1", org_id: ORG, sender_id: "ada", body: "Bring a chair", choice: "no_reply", people: 4, sent_for: "2026-11-08", created_at: "t1", events: PICNIC },
      { id: "m2", org_id: ORG, sender_id: "ada", body: "See you there", choice: "everyone", people: 9, sent_for: "2026-11-15", created_at: "t2", events: PICNIC },
      { id: "m3", org_id: ORG, sender_id: "ada", body: "Old host words", choice: "everyone", people: 2, sent_for: "2026-10-01", created_at: "t3", events: OLD_PICNIC },
      { id: "m4", org_id: ORG, sender_id: "ben", body: "Bens host words", choice: "going", people: 2, sent_for: "2026-11-08", created_at: "t4", events: PICNIC },
      { id: "m5", org_id: OTHER_ORG, sender_id: "ada", body: "Other church words", choice: "going", people: 2, sent_for: "2026-11-08", created_at: "t5", events: PICNIC },
    ],
    event_message_readers: [
      { org_id: ORG, reader_id: "ada", message_id: "m6", state: "pushed", event_messages: { body: "Doors at 9", sent_for: "2026-11-08", created_at: "t1", events: PICNIC } },
      { org_id: ORG, reader_id: "ada", message_id: "m7", state: "queued", event_messages: { body: "Doors at 10", sent_for: "2026-11-08", created_at: "t2", events: PICNIC } },
      { org_id: ORG, reader_id: "ada", message_id: "m8", state: "failed", event_messages: { body: "Never reached her", sent_for: "2026-11-08", created_at: "t3", events: PICNIC } },
      { org_id: ORG, reader_id: "ada", message_id: "m9", state: "emailed", event_messages: { body: "Left group words", sent_for: "2026-11-08", created_at: "t4", events: OLD_PICNIC } },
      { org_id: ORG, reader_id: "ben", message_id: "m6", state: "pushed", event_messages: { body: "Bens own message", sent_for: "2026-11-08", created_at: "t5", events: PICNIC } },
      { org_id: OTHER_ORG, reader_id: "ada", message_id: "m10", state: "pushed", event_messages: { body: "Other church message", sent_for: "2026-11-08", created_at: "t6", events: PICNIC } },
    ],
    notification_choices: [
      { org_id: ORG, profile_id: "ben", push_reminders: false },
      { org_id: OTHER_ORG, profile_id: "ada", push_reminders: false },
      { org_id: ORG, profile_id: "ada", push_reminders: true, push_new_events: false, email_new_events: true, push_serving: false, push_supper_club: true },
    ],
    serving_broadcasts: [{ org_id: ORG, sent_by: "ada", team_id: "t-setup", note: "Her note to the team" }],
    serving_signup_attendees: [
      { org_id: ORG, profile_id: "ada", serving_signups: { service_date: "2026-11-01", teams: { group_id: "g-grace", name: "Set-up" } } },
      { org_id: ORG, profile_id: "ben", serving_signups: { service_date: "2026-12-01", teams: { group_id: "g-grace", name: "Set-up" } } },
    ],
    giving_funds: [
      { org_id: ORG, steward_id: "ada", group_id: "g-grace", name: "Mission trip", description: "Summer", is_active: true, retire_on: null, groups: { name: "Grace" }, giving_fund_methods: [{ method: "venmo", custom_handle: "@ada" }] },
      { org_id: ORG, steward_id: "ben", co_steward_id: "ada", group_id: "g-grace", name: "Bens fund", groups: { name: "Grace" }, giving_fund_methods: [{ method: "venmo", custom_handle: "@bens-handle" }] },
      { org_id: OTHER_ORG, steward_id: "ada", group_id: "g-far", name: "Far fund", groups: { name: "Far" }, giving_fund_methods: [] },
    ],
    feedback: [
      { org_id: ORG, profile_id: "ada", type: "idea", message: "Her idea", created_at: "t" },
      { org_id: ORG, profile_id: "ben", type: "idea", message: "Someone elses idea", created_at: "t" },
      { org_id: OTHER_ORG, profile_id: "ada", type: "idea", message: "Far idea", created_at: "t" },
    ],
    team_join_requests: [
      { id: "r1", org_id: ORG, profile_id: "ada", status: "declined", created_at: "t1", answered_at: "t2", answered_by: "ben", teams: { group_id: "g-grace", name: "Set-up" } },
      { id: "r2", org_id: ORG, profile_id: "ada", status: "pending", created_at: "t3", answered_at: null, answered_by: null, teams: { group_id: "g-grace", name: "Set-up" } },
      { id: "r3", org_id: ORG, profile_id: "ada", status: "approved", created_at: "t4", answered_at: "t5", answered_by: "ben", teams: { group_id: "g-left", name: "Old team" } },
      { id: "r4", org_id: ORG, profile_id: "ben", status: "pending", created_at: "t6", answered_at: null, answered_by: null, teams: { group_id: "g-grace", name: "Bens team" } },
      { id: "r5", org_id: OTHER_ORG, profile_id: "ada", status: "pending", created_at: "t7", answered_at: null, answered_by: null, teams: { group_id: "g-far", name: "Far team" } },
    ],
    group_requests: [
      { org_id: ORG, requested_by: "ada", name: "Young couples", description: "Her pitch", status: "pending", created_at: "t" },
      { org_id: ORG, requested_by: "ben", name: "Bens group", description: "His pitch", status: "pending", created_at: "t" },
      { org_id: OTHER_ORG, requested_by: "ada", name: "Far group", description: "Far pitch", status: "pending", created_at: "t" },
    ],
    access_requests: [
      { org_id: ORG, email: "ADA_O@example.test", message: "Her note", status: "approved", created_at: "t" },
      { org_id: ORG, email: "ada_o@example.test", message: null, status: "approved", created_at: "t" },
      { org_id: ORG, email: "adaxo@example.test", message: "Lookalike note", status: "approved", created_at: "t" },
      { org_id: ORG, email: "ben@example.test", message: "Bens note", status: "approved", created_at: "t" },
      { org_id: OTHER_ORG, email: "ada_o@example.test", message: "Far note", status: "approved", created_at: "t" },
    ],
    supper_party_members: [
      {
        org_id: ORG,
        profile_id: "ada",
        supper_parties: {
          group_id: "g-grace",
          status: "signed_up",
          can_host: true,
          seats: 6,
          kids_welcome: true,
          access_notes: null,
          pets: "A dog",
          supper_rotations: { title: "Spring suppers" },
          supper_party_addresses: [{ address_line1: "1 Elm Street", address_line2: null, city: "Springfield", state: null, postal_code: null }],
          supper_party_notes: [{ food_notes: "No nuts" }],
        },
      },
      { org_id: ORG, profile_id: "ben", supper_parties: { group_id: "g-grace", status: "signed_up", supper_rotations: { title: "Bens rotation" }, supper_party_addresses: [], supper_party_notes: [{ food_notes: "Bens notes" }] } },
    ],
    supper_replies: [
      { org_id: ORG, profile_id: "ada", status: "going", updated_at: "t", suppers: { group_id: "g-grace", starts_at: "2027-01-09T00:00:00Z" } },
      { org_id: ORG, profile_id: "ben", status: "not_going", updated_at: "t", suppers: { group_id: "g-grace", starts_at: "2027-02-06T00:00:00Z" } },
    ],
    prayer_requests: [
      { id: "p1", org_id: ORG, group_id: "g-grace", author_id: "ada", body: "By name", is_anonymous: false, is_answered: false, created_at: "t4", groups: { name: "Grace" } },
      { id: "p2", org_id: ORG, group_id: "g-grace", author_id: "ada", body: "Quietly", is_anonymous: true, is_answered: true, created_at: "t2", groups: { name: "Grace" } },
      { id: "p3", org_id: ORG, group_id: "g-grace", author_id: "ben", body: "Bens request", is_anonymous: true, is_answered: false, created_at: "t", groups: { name: "Grace" } },
      { id: "p4", org_id: OTHER_ORG, group_id: "g-far", author_id: "ada", body: "Other church", is_anonymous: false, is_answered: false, created_at: "t", groups: { name: "Far" } },
      sealed("p5", "ada", "Sealed and hers", "t3"),
      sealed("p6", "ben", "Bens sealed request", "t5"),
    ],
    prayer_comments: [
      comment("c1", "ada", "Hers by name", "t2", { by: "name" }),
      comment("c2", "ada", "Hers, name hidden", "t3", { by: "hash", privately: true }),
      comment("c3", "ben", "Bens comment", "t4", { by: "name" }),
      comment("c4", "ben", "Bens hidden comment", "t5", { by: "hash" }),
      { ...comment("c5", "ada", "Other church comment", "t6", { by: "name" }), org_id: OTHER_ORG },
    ],
    announcement_comments: [
      { id: "ac1", org_id: ORG, author_id: "ada", body: "See you there", created_at: "t1", edited_at: null, announcements: { group_id: "g-grace", title: "Picnic", groups: { name: "Grace" } } },
      { id: "ac2", org_id: ORG, author_id: "ada", body: "Bringing salad", created_at: "t2", edited_at: "t3", announcements: { group_id: "g-grace", title: "Picnic", groups: { name: "Grace" } } },
      { id: "ac3", org_id: ORG, author_id: "ben", body: "Bens reply", created_at: "t2", edited_at: null, announcements: { group_id: "g-grace", title: "Picnic", groups: { name: "Grace" } } },
      { id: "ac4", org_id: OTHER_ORG, author_id: "ada", body: "Other church reply", created_at: "t2", edited_at: null, announcements: { group_id: "g-far", title: "Far", groups: { name: "Far" } } },
    ],
    announcement_reactions: [
      { id: "ar1", org_id: ORG, profile_id: "ada", emoji: "👍", created_at: "t1", announcements: { group_id: "g-grace", title: "Picnic", groups: { name: "Grace" } } },
      { id: "ar2", org_id: ORG, profile_id: "ben", emoji: "🙏", created_at: "t1", announcements: { group_id: "g-grace", title: "Picnic", groups: { name: "Grace" } } },
      { id: "ar3", org_id: OTHER_ORG, profile_id: "ada", emoji: "🎉", created_at: "t1", announcements: { group_id: "g-far", title: "Far", groups: { name: "Far" } } },
    ],
    conversation_members: [
      { org_id: ORG, profile_id: "ada", conversation_id: "cv-direct", joined_at: "2026-11-21T10:00:00Z", left_at: null, conversations: { kind: "direct", group_id: null, groups: null, teams: null, events: null } },
      { org_id: ORG, profile_id: "ada", conversation_id: "cv-grace", joined_at: "2026-12-02T10:00:00Z", left_at: null, conversations: { kind: "group", group_id: "g-grace", groups: { name: "Grace" }, teams: null, events: null } },
      { org_id: ORG, profile_id: "ada", conversation_id: "cv-setup", joined_at: "2026-12-03T10:00:00Z", left_at: null, conversations: { kind: "team", group_id: null, groups: null, teams: { group_id: "g-grace", name: "Set-up" }, events: null } },
      { org_id: ORG, profile_id: "ada", conversation_id: "cv-chat", joined_at: "2026-12-04T10:00:00Z", left_at: "2026-12-05T10:00:00Z", conversations: { kind: "chat", group_id: null, groups: null, teams: null, events: null } },
      { org_id: ORG, profile_id: "ben", conversation_id: "cv-bens", joined_at: "2026-12-06T10:00:00Z", left_at: null, conversations: { kind: "group", group_id: "g-bens", groups: { name: "Bens" }, teams: null, events: null } },
      { org_id: OTHER_ORG, profile_id: "ada", conversation_id: "cv-far", joined_at: "2026-12-07T10:00:00Z", left_at: null, conversations: { kind: "group", group_id: "g-far", groups: { name: "Far" }, teams: null, events: null } },
    ],
    devices: [
      { org_id: ORG, profile_id: "ada", created_at: "2026-11-30T10:00:00Z", last_seen_at: "2026-12-10T10:00:00Z", credential_key: "ada-key" },
      { org_id: ORG, profile_id: "ben", created_at: "2026-11-29T10:00:00Z", last_seen_at: "2026-12-11T10:00:00Z", credential_key: "ben-key" },
      { org_id: OTHER_ORG, profile_id: "ada", created_at: "2026-11-28T10:00:00Z", last_seen_at: "2026-12-12T10:00:00Z", credential_key: "far-key" },
    ],
    event_item_signups: [
      { id: "is1", org_id: ORG, profile_id: "ada", family_id: null, group_id: "g-grace", occurrence_date: "2026-11-15", note: "Lasagna", created_at: "t1", event_items: itemOf("Main dish", PICNIC, [{ occurrence_date: "2026-11-15", name: "Main course" }, { occurrence_date: "2026-11-22", name: "Mains" }]) },
      { id: "is2", org_id: ORG, profile_id: "ada", family_id: null, group_id: "g-grace", occurrence_date: "2026-11-08", note: null, created_at: "t2", event_items: itemOf("Cleanup", PICNIC) },
      { id: "is3", org_id: ORG, profile_id: "ada", family_id: null, group_id: "g-left", occurrence_date: "2026-10-01", note: "Her own pie", created_at: "t3", event_items: itemOf("Old dish", OLD_PICNIC) },
      { id: "is4", org_id: ORG, profile_id: null, family_id: "f1", group_id: "g-grace", occurrence_date: "2026-11-08", note: "Rolls", created_at: "t4", event_items: itemOf("Bread", PICNIC) },
      { id: "is5", org_id: ORG, profile_id: null, family_id: "f1", group_id: "g-bens", occurrence_date: "2026-11-08", note: "Bens group note", created_at: "t5", event_items: itemOf("Bens group dish", { group_id: "g-bens", title: "Bens event" }) },
      { id: "is6", org_id: ORG, profile_id: null, family_id: "f-ben", group_id: "g-grace", occurrence_date: "2026-11-08", note: "Bens household note", created_at: "t6", event_items: itemOf("Salad", PICNIC) },
      { id: "is7", org_id: ORG, profile_id: "ben", family_id: null, group_id: "g-grace", occurrence_date: "2026-11-08", note: "Bens item note", created_at: "t7", event_items: itemOf("Salad", PICNIC) },
      { id: "is8", org_id: OTHER_ORG, profile_id: "ada", family_id: null, group_id: "g-far", occurrence_date: "2026-11-08", note: "Other church item note", created_at: "t8", event_items: itemOf("Far dish", { group_id: "g-far", title: "Far" }) },
      { id: "is9", org_id: OTHER_ORG, profile_id: null, family_id: "f1", group_id: "g-grace", occurrence_date: "2026-11-08", note: "Other church household note", created_at: "t9", event_items: itemOf("Far dish", PICNIC) },
    ],
    event_items: [
      { id: "it1", org_id: ORG, added_by: "ada", name: "Chips", needed: 1, occurrence_date: "2026-11-08", created_at: "t1", events: PICNIC },
      { id: "it2", org_id: ORG, added_by: "ada", name: "Coffee", needed: 2, occurrence_date: null, created_at: "t2", events: PICNIC },
      { id: "it3", org_id: ORG, added_by: "ada", name: "Her own cider", needed: 1, occurrence_date: "2026-10-01", created_at: "t3", events: OLD_PICNIC },
      { id: "it4", org_id: ORG, added_by: "ben", name: "Bens chips", needed: 1, occurrence_date: "2026-11-08", created_at: "t4", events: PICNIC },
      { id: "it5", org_id: OTHER_ORG, added_by: "ada", name: "Other church chips", needed: 1, occurrence_date: "2026-11-08", created_at: "t5", events: PICNIC },
    ],
  };
  const fake = fakeService(tables);
  createServiceClient.mockResolvedValue(fake.client);
  return { tables, ...fake };
}

/** An item as a sign-up embeds it: a host's, with the dates changed on their own. */
function itemOf(name: string, event: { group_id: string; title: string }, dates: { occurrence_date: string; name: string | null }[] = []) {
  return { name, added_by: "host", events: event, event_item_dates: dates };
}

function comment(id: string, writer: string, text: string, created_at: string, opts: { by: "name" | "hash"; privately?: boolean }) {
  return {
    id,
    org_id: ORG,
    request_id: "p1",
    writer_id: opts.by === "name" ? writer : null,
    writer_hash: opts.by === "hash" ? authorHash(KEYS, ORG, id, writer) : null,
    body_ciphertext: encryptBody(KEYS, ORG, id, text),
    only_asker: opts.privately ?? false,
    hide_name: opts.by === "hash",
    created_at,
    prayer_requests: { group_id: "g-grace", groups: { name: "Grace" } },
  };
}

beforeEach(() => {
  keys = KEYS;
  createServiceClient.mockReset();
  rpc.mockClear();
  sentNotes = { data: [], error: null };
  familyLinks = { data: [], error: null };
});

describe("buildAccountExport", () => {
  it("holds this person's own rows and nobody else's", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    const text = JSON.stringify(data);
    expect(data?.profile.first_name).toBe("Ada");
    expect(data?.profile.created_at).toBe("2026-01-02T00:00:00Z");
    expect(data?.groups).toEqual([
      { group: "Grace", role: "leader", joined_at: "t", member_since: { year: 2015, month: 9, day: null } },
    ]);
    expect(data?.rsvps.map((r) => [r.event, r.date, r.status])).toEqual([
      ["Picnic", "2026-11-08", "yes"],
      ["Picnic", "2026-11-15", "maybe"],
    ]);
    // The household's set and one of their own, without the title of an event in a group they left.
    expect(data?.event_head_counts).toEqual([
      { event: "Picnic", date: "2026-11-08", others_coming_adults: 1, others_coming_kids: 0, kids_needing_childcare: 1, others_coming_choices: [{ question: "Meal", choice: "Chicken", people: 1 }] },
      { event: null, date: "2026-11-15", others_coming_adults: 2, others_coming_kids: 0, kids_needing_childcare: 0, others_coming_choices: [{ question: null, choice: null, people: 2 }] },
    ]);
    // Their own words outlive the group; what its hosts wrote does not.
    expect(data?.event_notes).toEqual([{ event: null, date: "2026-11-15", note: "Bringing pie" }]);
    expect(data?.event_question_answers).toEqual([
      { event: "Picnic", date: "2026-11-08", question: "Favorite song", answer: "Amazing Grace" },
      { event: "Picnic", date: "2026-11-08", question: "Meal", answer: "Chicken" },
      { event: null, date: "2026-11-15", question: null, answer: "Hymn 12" },
      { event: null, date: "2026-11-15", question: null, answer: null },
    ]);
    expect(data?.event_food_needs).toEqual([{ event: "Picnic", date: "2026-11-08", food_needs: "No nuts" }]);
    expect(data?.event_every_date_answers).toEqual([
      { event: "Picnic", status: "yes", answered_at: "t" },
      { event: null, status: "no", answered_at: "t" },
    ]);
    expect(data?.event_every_date_head_counts).toEqual([
      { event: "Picnic", others_coming_adults: 1, others_coming_kids: 2, kids_needing_childcare: 1, others_coming_choices: [{ question: "Meal", choice: "Chicken", people: 3 }] },
    ]);
    expect(data?.event_every_date_notes).toEqual([{ event: null, note: "Always early" }]);
    expect(data?.event_every_date_question_answers).toEqual([
      { event: "Picnic", question: "Favorite psalm", answer: "Psalm 23" },
      { event: null, question: null, answer: null },
    ]);
    expect(data?.event_every_date_food_needs).toEqual([{ event: "Picnic", food_needs: "No eggs" }]);
    expect(data?.event_answer_notices).toEqual([{ event: "Picnic", choice: "each", chosen_at: "t" }]);
    expect(data?.serving_turns).toEqual([{ team: "Set-up", date: "2026-11-01" }]);
    for (const other of ["Ben", "Bens", "2026-12-01", "Other church", "Old "]) {
      expect(text).not.toContain(other);
    }
  });

  it("includes the messages they sent as a host and the ones that reached them, for the groups they are in now", async () => {
    const { tables } = setup();
    createServiceClient.mockResolvedValue(fakeService(tables).client);
    const file = await buildAccountExport(ORG, "ada");
    expect(file?.event_messages_sent).toEqual([
      { event: "Picnic", date: "2026-11-15", sent_to: "everyone", people: 9, message: "See you there", sent_at: "t2" },
      { event: "Picnic", date: "2026-11-08", sent_to: "no_reply", people: 4, message: "Bring a chair", sent_at: "t1" },
    ]);
    expect(file?.event_messages_received).toEqual([
      { event: "Picnic", date: "2026-11-08", message: "Doors at 10", sent_at: "t2" },
      { event: "Picnic", date: "2026-11-08", message: "Doors at 9", sent_at: "t1" },
    ]);
    expect(JSON.stringify(file)).not.toMatch(/Old host words|Bens host words|Other church|Never reached her|Left group words|Bens own message/);
  });

  it("includes the notes they sent as a host, read as the person", async () => {
    setup();
    sentNotes.data = [
      { group_id: "g-grace", event_title: "Picnic", action: "change", occurrence_date: null, note: "Park behind", told_at: "t1" },
      { group_id: "g-grace", event_title: "Hike", action: "cancel", occurrence_date: "2026-11-15", note: "Rained out", told_at: "t2" },
    ];
    const data = await buildAccountExport(ORG, "ada");
    expect(rpc).toHaveBeenCalledWith("my_event_notes");
    expect(data?.event_change_notes).toEqual([
      { event: "Picnic", sent_with: "change", date: null, note: "Park behind", sent_at: "t1" },
      { event: "Hike", sent_with: "cancel", date: "2026-11-15", note: "Rained out", sent_at: "t2" },
    ]);
    sentNotes = { data: null, error: { code: "500" } };
    await expect(buildAccountExport(ORG, "ada")).rejects.toThrow();
  });

  it("includes their family links and requests, read as the person", async () => {
    setup();
    const person = (first: string) => ({ first_name: first, last_name: "Rowe", preferred_name: null, suffix: null });
    familyLinks.data = [
      { kind: "link", person_is: "parent", ...person("Cal"), status: "accepted", created_at: "t1" },
      { kind: "sent", person_is: "child", ...person("Dee"), status: "waiting", created_at: "t2" },
      { kind: "got", person_is: "child", ...person("Eli"), status: "declined", created_at: "t3" },
    ];
    const data = await buildAccountExport(ORG, "ada");
    expect(rpc).toHaveBeenCalledWith("family_links_export");
    expect(data?.family).toEqual([
      { name: "Cal Rowe", they_are_your: "parent", asked_by: null, status: "accepted", since: "t1" },
      { name: "Dee Rowe", they_are_your: "child", asked_by: "you", status: "waiting", since: "t2" },
      { name: "Eli Rowe", they_are_your: "child", asked_by: "them", status: "declined", since: "t3" },
    ]);
    familyLinks = { data: null, error: { code: "500" } };
    await expect(buildAccountExport(ORG, "ada")).rejects.toThrow();
  });

  it("gives the real day of an answer kept under a stand-in one after its event moved", async () => {
    const { tables } = setup();
    for (const row of [...tables.rsvps, ...tables.event_answer_notes, ...tables.event_answer_counts, ...tables.event_short_answers, ...tables.event_removals]) {
      if (typeof row.occurrence_date === "string") row.occurrence_date = row.occurrence_date.replace("2026", "2054");
    }
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.rsvps.map((r) => r.date)).toEqual(["2026-11-08", "2026-11-15"]);
    expect(JSON.stringify(data)).not.toContain("2054");
    const today = new Date("2026-12-24T12:00:00Z");
    expect(["2082-11-08", "1998-11-08", "2028-02-29", "2024-01-01"].map((day) => realDay(day, today))).toEqual(["2026-11-08", "2026-11-08", "2028-02-29", "2024-01-01"]);
  });

  it("includes which notices they want, by push and by email", async () => {
  setup();
  const file = await buildAccountExport(ORG, "ada");
  expect(file?.notification_choices).toMatchObject({
    push_reminders: true,
    push_new_events: false,
    email_new_events: true,
    push_serving: false,
    push_supper_club: true,
  });
  // The download reads the columns the Settings rows read, so a new row is in it.
  expect(NOTICE_COLUMNS.split(", ")).toEqual(expect.arrayContaining(["push_new_events", "email_new_events"]));
});

it("leaves out the notes they sent with a team's open dates, which are the team's", async () => {
  setup();
  expect(JSON.stringify(await buildAccountExport(ORG, "ada"))).not.toContain("Her note to the team");
});

it("leaves out what a team's page holds, which names nobody as its author", async () => {
  const { tables } = setup();
  createServiceClient.mockResolvedValue(fakeService(tables).client);
  tables.team_pages = [{ org_id: ORG, team_id: "t-setup", about: "What the team does" }];
  tables.team_page_items = [{ id: "i1", org_id: ORG, team_id: "t-setup", kind: "link", title: "Her slides", url: "https://slides.test" }];
  const file = JSON.stringify(await buildAccountExport(ORG, "ada"));
  expect(file).not.toContain("What the team does");
  expect(file).not.toContain("Her slides");
});

it("includes their anonymous prayer requests, found by the hash and opened, newest first", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.prayer_requests.map((p) => [p.body, p.anonymous])).toEqual([
      ["By name", false],
      ["Sealed and hers", true],
      ["Quietly", true],
    ]);
    expect(JSON.stringify(data)).not.toContain("Bens sealed request");
  });

  it("includes their own comments, named and hidden-name, opened and newest first, and no one else's", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.prayer_comments).toEqual([
      { group: "Grace", body: "Hers, name hidden", only_the_person_who_asked: true, name_hidden: true, posted_at: "t3" },
      { group: "Grace", body: "Hers by name", only_the_person_who_asked: false, name_hidden: false, posted_at: "t2" },
    ]);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Bens");
    expect(text).not.toContain("Other church comment");
  });

  it("includes their own comments on and reactions to announcements, newest first, and no one else's", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.announcement_comments).toEqual([
      { group: "Grace", announcement: "Picnic", body: "Bringing salad", posted_at: "t2", edited_at: "t3" },
      { group: "Grace", announcement: "Picnic", body: "See you there", posted_at: "t1", edited_at: null },
    ]);
    expect(data?.announcement_reactions).toEqual([
      { group: "Grace", announcement: "Picnic", emoji: "👍", reacted_at: "t1" },
    ]);
    const text = JSON.stringify(data);
    for (const other of ["Bens reply", "Other church reply", "🙏", "🎉"]) expect(text).not.toContain(other);
  });

  it("leaves out the announcement and group of a group they have left, keeping their own words", async () => {
    const { tables } = setup();
    const left = { group_id: "g-old", title: "Retreat sign-ups", groups: { name: "Old group" } };
    tables.announcement_comments.push({ id: "ac5", org_id: ORG, author_id: "ada", body: "Count me in", created_at: "t4", edited_at: null, announcements: left });
    tables.announcement_reactions.push({ id: "ar4", org_id: ORG, profile_id: "ada", emoji: "🎈", created_at: "t2", announcements: left });
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.announcement_comments[0]).toEqual({ group: null, announcement: null, body: "Count me in", posted_at: "t4", edited_at: null });
    expect(data?.announcement_reactions[0]).toEqual({ group: null, announcement: null, emoji: "🎈", reacted_at: "t2" });
    expect(data?.announcement_reactions[1]).toMatchObject({ group: "Grace", announcement: "Picnic" });
    const text = JSON.stringify(data);
    for (const theirs of ["Retreat sign-ups", "Old group"]) expect(text).not.toContain(theirs);
  });

  describe("for a group they have left", () => {
    const LEFT = "g-old";
    const GROUPS_WORDS = ["Old group", "Old picnic", "old-event-start", "Old team", "Old rotation", "Old fund", "Old fund's purpose"];
    const withoutTheGroups = (data: unknown) => {
      const text = JSON.stringify(data);
      for (const theirs of GROUPS_WORDS) expect(text).not.toContain(theirs);
    };

    it("keeps an RSVP's date, answer and time, without the event's title or start", async () => {
      const { tables } = setup();
      tables.rsvps.push({ org_id: ORG, user_id: "ada", status: "yes", occurrence_date: "2026-10-04", waiting_order: 3, from_series: false, created_at: "t9", events: { group_id: LEFT, title: "Old picnic", start_time: "old-event-start" } });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.rsvps[2]).toEqual({ event: null, event_starts_at: null, date: "2026-10-04", status: "yes", on_waiting_list: true, from_answer_for_every_date: false, answered_at: "t9" });
      expect(data?.rsvps[0]).toMatchObject({ event: "Picnic", event_starts_at: "s", on_waiting_list: false });
      withoutTheGroups(data);
    });

    it("keeps a prayer request's words, by name or anonymous, without the group's name", async () => {
      const { tables } = setup();
      tables.prayer_requests.push(
        { id: "p7", org_id: ORG, group_id: LEFT, author_id: "ada", body: "From before", is_anonymous: false, is_answered: true, created_at: "t8", groups: { name: "Old group" } },
        { ...sealed("p8", "ada", "Sealed from before", "t9"), group_id: LEFT, groups: { name: "Old group" } },
      );
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.prayer_requests.slice(0, 2)).toEqual([
        { group: null, body: "Sealed from before", anonymous: true, answered: false, posted_at: "t9" },
        { group: null, body: "From before", anonymous: false, answered: true, posted_at: "t8" },
      ]);
      expect(data?.prayer_requests[2]).toMatchObject({ group: "Grace", body: "By name" });
      withoutTheGroups(data);
    });

    it("keeps a comment on a prayer request, named or hidden-name, without the group's name", async () => {
      const { tables } = setup();
      const onOldRequest = { prayer_requests: { group_id: LEFT, groups: { name: "Old group" } } };
      tables.prayer_comments.push(
        { ...comment("c6", "ada", "Praying, by name", "t8", { by: "name" }), ...onOldRequest },
        { ...comment("c7", "ada", "Praying, name hidden", "t9", { by: "hash" }), ...onOldRequest },
      );
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.prayer_comments.slice(0, 2)).toEqual([
        { group: null, body: "Praying, name hidden", only_the_person_who_asked: false, name_hidden: true, posted_at: "t9" },
        { group: null, body: "Praying, by name", only_the_person_who_asked: false, name_hidden: false, posted_at: "t8" },
      ]);
      expect(data?.prayer_comments[2]).toMatchObject({ group: "Grace" });
      withoutTheGroups(data);
    });

    it("keeps a serving turn's date, without the team's name", async () => {
      const { tables } = setup();
      tables.serving_signup_attendees.push({ org_id: ORG, profile_id: "ada", serving_signups: { service_date: "2026-09-06", teams: { group_id: LEFT, name: "Old team" } } });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.serving_turns).toEqual([
        { team: "Set-up", date: "2026-11-01" },
        { team: null, date: "2026-09-06" },
      ]);
      withoutTheGroups(data);
    });

    it("keeps a Supper club sign-up's answers, address and food notes, and a reply, without the rotation's title", async () => {
      const { tables } = setup();
      tables.supper_party_members.push({
        org_id: ORG,
        profile_id: "ada",
        supper_parties: {
          group_id: LEFT,
          status: "withdrawn",
          can_host: false,
          seats: null,
          kids_welcome: null,
          access_notes: "Side door",
          pets: null,
          supper_rotations: { title: "Old rotation" },
          supper_party_addresses: [{ address_line1: "2 Oak Road", address_line2: null, city: "Shelbyville", state: null, postal_code: null }],
          supper_party_notes: [{ food_notes: "Vegetarian" }],
        },
      });
      tables.supper_replies.push({ org_id: ORG, profile_id: "ada", status: "not_going", updated_at: "t9", suppers: { group_id: LEFT, starts_at: "2026-06-06T00:00:00Z" } });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.supper_club_sign_ups[1]).toEqual({
        rotation: null,
        status: "withdrawn",
        can_host: false,
        seats: null,
        kids_welcome: null,
        access_notes: "Side door",
        pets: null,
        address: { address_line1: "2 Oak Road", address_line2: null, city: "Shelbyville", state: null, postal_code: null },
        food_notes: "Vegetarian",
      });
      expect(data?.supper_club_sign_ups[0]).toMatchObject({ rotation: "Spring suppers" });
      expect(data?.supper_club_replies[1]).toEqual({ supper_starts_at: null, status: "not_going", answered_at: "t9" });
      withoutTheGroups(data);
    });

    it("keeps when they joined a team, without the team's name", async () => {
      const { tables } = setup();
      tables.team_members.push({ org_id: ORG, profile_id: "ada", is_leader: true, assigned_at: "t9", teams: { group_id: LEFT, name: "Old team" } });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.teams).toEqual([
        { team: "Set-up", is_team_lead: false, joined_at: "t" },
        { team: null, is_team_lead: true, joined_at: "t9" },
      ]);
      withoutTheGroups(data);
    });

    it("keeps their payment methods on a fund, without the fund's name, description or group", async () => {
      const { tables } = setup();
      tables.giving_funds.push({ org_id: ORG, steward_id: "ada", group_id: LEFT, name: "Old fund", description: "Old fund's purpose", is_active: false, retire_on: "2026-08-01", groups: { name: "Old group" }, giving_fund_methods: [{ method: "venmo", custom_handle: "@ada-old" }] });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.funds_you_receive[1]).toEqual({
        fund: null,
        group: null,
        description: null,
        active: false,
        retire_on: "2026-08-01",
        payment_methods: [{ method: "venmo", handle: "@ada-old" }],
      });
      expect(data?.funds_you_receive[0]).toMatchObject({ fund: "Mission trip", group: "Grace" });
      withoutTheGroups(data);
    });

    it("treats a row that names no group as one they have left", async () => {
      const { tables } = setup();
      tables.rsvps.push({ org_id: ORG, user_id: "ada", status: "yes", occurrence_date: "2026-10-11", created_at: "t9", events: { title: "Old picnic", start_time: "old-event-start" } });
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.rsvps[2]).toMatchObject({ event: null, event_starts_at: null, date: "2026-10-11" });
    });
  });

  describe("Messages", () => {
    it("lists the conversations they're in, newest first, with when they joined and left, and their phones", async () => {
      setup();
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.messages.conversations).toEqual([
        { kind: "chat", group: null, team: null, event: null, joined_at: "2026-12-04T10:00:00Z", left_at: "2026-12-05T10:00:00Z" },
        { kind: "team", group: null, team: "Set-up", event: null, joined_at: "2026-12-03T10:00:00Z", left_at: null },
        { kind: "group", group: "Grace", team: null, event: null, joined_at: "2026-12-02T10:00:00Z", left_at: null },
        { kind: "direct", group: null, team: null, event: null, joined_at: "2026-11-21T10:00:00Z", left_at: null },
      ]);
      expect(data?.messages.phones).toEqual([
        { added_at: "2026-11-30T10:00:00Z", last_seen_at: "2026-12-10T10:00:00Z" },
      ]);
      const text = JSON.stringify(data?.messages);
      for (const other of ["Bens", "Far", "2026-12-06", "2026-12-07", "2026-11-29", "key"]) {
        expect(text).not.toContain(other);
      }
    });

    it("holds no message content, and says why", async () => {
      setup();
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.messages.note).toMatch(/can't read your messages/);
      expect(data?.messages.note).toMatch(/Export my messages/);
      const keys = new Set<string>();
      const walk = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object")
          for (const [k, v] of Object.entries(value)) {
            keys.add(k);
            walk(v);
          }
      };
      walk(data?.messages);
      for (const content of ["text", "body", "ciphertext", "message", "direct_key", "credential_key"]) {
        expect(keys).not.toContain(content);
      }
    });

    it("lists an event's chat, named only while they are in its group", async () => {
      const { tables } = setup();
      const chat = (id: string, group_id: string, title: string, joined_at: string) => ({
        org_id: ORG, profile_id: "ada", conversation_id: id, joined_at, left_at: null,
        conversations: { kind: "event", group_id: null, groups: null, teams: null, events: { group_id, title } },
      });
      tables.conversation_members.push(
        chat("cv-picnic", "g-grace", "Picnic", "2026-10-02T10:00:00Z"),
        chat("cv-old-supper", "g-old", "Old supper", "2026-10-01T10:00:00Z"),
      );
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.messages.conversations.slice(-2)).toEqual([
        { kind: "event", group: null, team: null, event: "Picnic", joined_at: "2026-10-02T10:00:00Z", left_at: null },
        { kind: "event", group: null, team: null, event: null, joined_at: "2026-10-01T10:00:00Z", left_at: null },
      ]);
      expect(JSON.stringify(data?.messages)).not.toContain("Old supper");
    });

    it("leaves out a group's or team's name once they have left the group", async () => {
      const { tables } = setup();
      tables.conversation_members.push(
        { org_id: ORG, profile_id: "ada", conversation_id: "cv-old", joined_at: "2026-10-01T10:00:00Z", left_at: null, conversations: { kind: "group", group_id: "g-old", groups: { name: "Old group" }, teams: null, events: null } },
        { org_id: ORG, profile_id: "ada", conversation_id: "cv-old-team", joined_at: "2026-09-01T10:00:00Z", left_at: null, conversations: { kind: "team", group_id: null, groups: null, teams: { group_id: "g-old", name: "Old team" }, events: null } },
      );
      const data = await buildAccountExport(ORG, "ada");
      expect(data?.messages.conversations.slice(-2)).toEqual([
        { kind: "group", group: null, team: null, event: null, joined_at: "2026-10-01T10:00:00Z", left_at: null },
        { kind: "team", group: null, team: null, event: null, joined_at: "2026-09-01T10:00:00Z", left_at: null },
      ]);
      const text = JSON.stringify(data);
      for (const theirs of ["Old group", "Old team"]) expect(text).not.toContain(theirs);
    });
  });

  it("still counts a group past the first page of memberships as a current one", async () => {
    const { tables } = setup();
    for (let i = 0; i < 1000; i++) {
      tables.group_members.push({ org_id: ORG, profile_id: "ada", group_id: `g-${i}`, role: "member", joined_at: "t", groups: { name: `Group ${i}` } });
    }
    tables.team_members.push({ org_id: ORG, profile_id: "ada", is_leader: false, assigned_at: "t9", teams: { group_id: "g-999", name: "Late team" } });
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.groups).toHaveLength(1001);
    expect(data?.teams[1]).toMatchObject({ team: "Late team" });
  });

  it("includes Member since for each group, and null where there is no date or it was cleared", async () => {
    const { tables } = setup();
    tables.group_members.push(
      { org_id: ORG, profile_id: "ada", group_id: "g-day", role: "member", joined_at: "t", groups: { name: "Day" }, group_member_since: [{ since_year: 2020, since_month: 2, since_day: 29 }] },
      { org_id: ORG, profile_id: "ada", group_id: "g-cleared", role: "member", joined_at: "t", groups: { name: "Cleared" }, group_member_since: [{ since_year: null, since_month: null, since_day: null }] },
      { org_id: ORG, profile_id: "ada", group_id: "g-none", role: "member", joined_at: "t", groups: { name: "None" }, group_member_since: [] },
    );
    const data = await buildAccountExport(ORG, "ada");
    expect(Object.fromEntries(data!.groups.map((g) => [g.group, g.member_since]))).toEqual({
      Grace: { year: 2015, month: 9, day: null },
      Day: { year: 2020, month: 2, day: 29 },
      Cleared: null,
      None: null,
    });
  });

  it("lists the cancelled events they removed, with no name for a group they left", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.cancelled_events_removed_from_calendar).toEqual([
      { event: PICNIC.title, date: "2026-11-08", removed_at: "t1" },
      { event: null, date: null, removed_at: "t2" },
    ]);
  });

  it("includes their sign-ups on event lists, with the item's name as its date shows it", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.event_item_sign_ups).toEqual([
      // A group they left: their own note and date, and nothing the group wrote.
      { event: null, date: "2026-10-01", item: null, note: "Her own pie", signed_up_at: "t3" },
      { event: "Picnic", date: "2026-11-08", item: "Cleanup", note: null, signed_up_at: "t2" },
      // A host changed the item for this date only.
      { event: "Picnic", date: "2026-11-15", item: "Main course", note: "Lasagna", signed_up_at: "t1" },
    ]);
  });

  it("marks their household's sign-ups as the household's, only in a group they are in and not while pending", async () => {
    const { tables } = setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.event_item_household_sign_ups).toEqual([
      { event: "Picnic", date: "2026-11-08", item: "Bread", note: "Rolls", signed_up_at: "t4", household: true },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/Salad|Far dish|household note|item note/);
    tables.profiles[0].role = "pending";
    expect((await buildAccountExport(ORG, "ada"))?.event_item_household_sign_ups).toEqual([]);
    tables.profiles[0].role = "member";
    tables.profiles[0].family_id = null;
    expect((await buildAccountExport(ORG, "ada"))?.event_item_household_sign_ups).toEqual([]);
  });

  it("includes the items they added to event lists, by name after they leave the group too", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.event_items_added).toEqual([
      { event: "Picnic", date: "2026-11-08", item: "Chips", number_needed: 1, added_at: "t1" },
      { event: "Picnic", date: null, item: "Coffee", number_needed: 2, added_at: "t2" },
      { event: null, date: "2026-10-01", item: "Her own cider", number_needed: 1, added_at: "t3" },
    ]);
  });

  it("names an item they added themselves on their sign-up, and gives a sign-up's real day", async () => {
    const { tables } = setup();
    tables.event_item_signups = [
      { id: "is1", org_id: ORG, profile_id: "ada", family_id: null, group_id: "g-left", occurrence_date: "2054-11-08", note: null, created_at: "t1", event_items: { ...itemOf("Her own cider", OLD_PICNIC), added_by: "ada" } },
    ];
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.event_item_sign_ups).toEqual([{ event: null, date: "2026-11-08", item: "Her own cider", note: null, signed_up_at: "t1" }]);
  });

  it("reads no table beyond the ones the sections already read", async () => {
    const { client } = setup();
    const from = vi.spyOn(client, "from");
    await buildAccountExport(ORG, "ada");
    const reads = from.mock.calls.map(([table]) => table);
    // Distinct tables: a paged read asks for a table more than once.
    expect([...new Set(reads)].sort()).toEqual([
      "access_requests",
      "account_dates",
      "announcement_comments",
      "announcement_reactions",
      "conversation_members",
      "devices",
      "event_answer_choices",
      "event_answer_counts",
      "event_answer_food_needs",
      "event_answer_notes",
      "event_choice_answers",
      "event_item_signups",
      "event_items",
      "event_message_readers",
      "event_messages",
      "event_removals",
      "event_series_answers",
      "event_series_choice_answers",
      "event_series_counts",
      "event_series_food_needs",
      "event_series_notes",
      "event_series_short_answers",
      "event_short_answers",
      "family_members",
      "family_units",
      "feedback",
      "giving_funds",
      "group_members",
      "group_requests",
      "notification_choices",
      "prayer_comments",
      "prayer_requests",
      "profiles",
      "rsvps",
      "serving_signup_attendees",
      "supper_party_members",
      "supper_replies",
      "team_join_requests",
      "team_members",
    ]);
  });

  it("finds their anonymous requests past the first page of the church's", async () => {
    const { tables, state } = setup();
    const others = Array.from({ length: 1000 }, (_, i) => sealed(`b${i}`, "ben", "Not hers", "t0"));
    tables.prayer_requests = [...others, ...tables.prayer_requests];
    state.maxRows = 1000;
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.prayer_requests.map((p) => p.body)).toContain("Sealed and hers");
  });

  it("throws rather than leave out their requests when the prayer keys are missing", async () => {
    setup();
    keys = null;
    await expect(buildAccountExport(ORG, "ada")).rejects.toThrow();
  });

  it("includes the funds they receive, with their payment methods, and no one else's", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.funds_you_receive).toEqual([
      {
        fund: "Mission trip",
        group: "Grace",
        description: "Summer",
        active: true,
        retire_on: null,
        payment_methods: [{ method: "venmo", handle: "@ada" }],
      },
    ]);
    const text = JSON.stringify(data);
    expect(text).not.toContain("@bens-handle");
    expect(text).not.toContain("Far fund");
  });

  it("includes their Supper club sign-up with its address and food needs, and their replies", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.supper_club_sign_ups).toEqual([
      {
        rotation: "Spring suppers",
        status: "signed_up",
        can_host: true,
        seats: 6,
        kids_welcome: true,
        access_notes: null,
        pets: "A dog",
        address: { address_line1: "1 Elm Street", address_line2: null, city: "Springfield", state: null, postal_code: null },
        food_notes: "No nuts",
      },
    ]);
    expect(data?.supper_club_replies).toEqual([
      { supper_starts_at: "2027-01-09T00:00:00Z", status: "going", answered_at: "t" },
    ]);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Bens notes");
    expect(text).not.toContain("Bens rotation");
  });

  it("includes their own feedback and no one else's", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.feedback).toEqual([{ type: "idea", message: "Her idea", sent_at: "t" }]);
  });

  it("lists household entries except ones claimed by someone else, with no internal ids", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.household_entries).toEqual([{ first_name: "Ada" }, { first_name: "Kid" }]);
    expect(data?.household).toMatchObject({ family_name: "Okafor" });
  });

  it("carries a household entry's birth year only when the column is there", async () => {
    const { tables } = setup();
    tables.family_members[2].birth_year = 2015;
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.household_entries[1]).toEqual({ first_name: "Kid", birth_year: 2015 });
  });

  it("leaves a new household entry column out until it's listed", async () => {
    const { tables } = setup();
    tables.family_members[2].some_internal_flag = true;
    const data = await buildAccountExport(ORG, "ada");
    expect(JSON.stringify(data?.household_entries)).not.toContain("some_internal_flag");
  });

  it("carries a null birth year as a null, for a child whose year was cleared", async () => {
    const { tables } = setup();
    tables.family_members[2].birth_year = null;
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.household_entries[1]).toEqual({ first_name: "Kid", birth_year: null });
  });

  it("includes the group requests they wrote, in this church only", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.group_requests).toEqual([
      { name: "Young couples", description: "Her pitch", status: "pending", requested_at: "t" },
    ]);
  });

  it("includes their own requests to join a team, with the answer and never who gave it", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.team_requests).toEqual([
      { team: "Set-up", asked_at: "t1", answer: "declined", answered_at: "t2" },
      { team: "Set-up", asked_at: "t3", answer: null, answered_at: null },
      // The team of a group they left is that group's, so only their own dates stay.
      { team: null, asked_at: "t4", answer: "approved", answered_at: "t5" },
    ]);
    expect(JSON.stringify(data)).not.toContain("answered_by");
  });

  it("includes the message on their access request, matched exactly on their address", async () => {
    setup();
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.access_requests).toEqual([{ message: "Her note", status: "approved", sent_at: "t" }]);
  });

  it("has no access requests when their profile has no address", async () => {
    const { tables } = setup();
    tables.profiles[0].email = null;
    const data = await buildAccountExport(ORG, "ada");
    expect(data?.access_requests).toEqual([]);
  });

  it("is null for someone with no profile in this church", async () => {
    setup();
    expect(await buildAccountExport(OTHER_ORG, "ada")).toBeNull();
  });

  it.each(["group_members", "team_members", "rsvps", "event_answer_counts", "event_answer_notes", "event_short_answers", "event_choice_answers", "event_answer_food_needs", "event_answer_choices", "event_removals", "event_series_answers", "event_series_counts", "event_series_notes", "event_series_short_answers", "event_series_choice_answers", "event_series_food_needs", "serving_signup_attendees", "prayer_requests", "prayer_comments", "announcement_comments", "announcement_reactions", "giving_funds", "feedback", "family_units", "family_members", "group_requests", "team_join_requests", "access_requests", "conversation_members", "devices"])(
    "throws rather than build a partial file when %s can't be read",
    async (table) => {
      const { failures } = setup();
      failures.push({ table, op: "select" });
      await expect(buildAccountExport(ORG, "ada")).rejects.toThrow();
    },
  );
});

it("holds none of an event's getting there details, which are the event's and not the person's", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./export.ts", import.meta.url), "utf8");
  for (const column of ["parking", "entrance", "accessibility", "contact_profile_id"]) {
    expect(source).not.toContain(column);
  }
});
