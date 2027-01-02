// Supper club notices sent from the app: the tables once published, a
// supper's new date once moved, a supper that is off once its date is
// deleted, and a rotation that is off once deleted. Each goes as a push first, and as an email to whoever no push is
// known to have reached. The recipients' addresses and phones are readable
// only on the service client, so every chain here filters on the orgId the
// route resolved from the caller's session, and recipients come only from the
// seats of the tables concerned, or for a deleted rotation from the people
// supper_rotation_delete() returned.

import { formatFromHeader, resolveEmailBranding } from "@/lib/email/identity";
import { OUT_OF_TIME, sendEmail } from "@/lib/email/send";
import { siteConfig } from "@/lib/config";
import { logError } from "@/lib/log";
import { pushChoiceOff, sendPushFirst } from "@/lib/notifications/pushFirst";
import { createServiceClient } from "@/lib/supabase/server";
import { orgTimeZoneById } from "@/lib/time/orgZone";
import {
  rotationOffEmail,
  supperCancelledEmail,
  supperMovedEmail,
  supperTablesEmail,
  greetingName,
  type RenderedEmail,
} from "@/supabase/functions/_shared/email-html";
import type { PushFirstPerson } from "@/supabase/functions/_shared/push-first";
import {
  type RotationOffNotice,
  rotationOffPush,
  supperMovedPush,
  supperOffPush,
  supperPushNotice,
  type SupperPushText,
  yourTablePush,
} from "@/supabase/functions/_shared/supper-push";
import type { NotifyResult } from "./emailOutcome";
import { supperWhen, partyName } from "./labels";

/** How a send went, and the work to run once the caller is answered. */
export interface Notified {
  result: NotifyResult;
  /** Reads what became of the pushes, and emails whoever got none after all. */
  followUp: () => Promise<void>;
}

const NOTHING: Notified = { result: { sent: 0, failed: 0 }, followUp: async () => {} };

type Service = Awaited<ReturnType<typeof createServiceClient>>;

interface Recipient {
  id: string;
  /** Null when no email may go to them: no address, or Supper club email off. */
  email: string | null;
  /** An account, with Supper club push on. */
  push: boolean;
  name: string | null;
}

// The ids go in the request's address, which has a length limit a whole rotation's people can pass.
const PEOPLE_CHUNK = 100;

/** The people a Supper club email or push may reach, of those named, in this church. */
async function recipients(service: Service, orgId: string, profileIds: string[]): Promise<Map<string, Recipient>> {
  if (profileIds.length === 0) return new Map();
  const chunks = Array.from({ length: Math.ceil(profileIds.length / PEOPLE_CHUNK) }, (_, i) =>
    profileIds.slice(i * PEOPLE_CHUNK, (i + 1) * PEOPLE_CHUNK),
  );
  const reads = await Promise.all(
    chunks.map((ids) =>
      service
        .from("profiles")
        .select("id, email, first_name, preferred_name, role, email_supper_club, has_login")
        .eq("org_id", orgId)
        .in("id", ids),
    ),
  );
  if (reads.some((r) => r.error)) throw new Error("Failed to load Supper club recipients");
  const people = reads.flatMap((r) => r.data ?? []).filter((p) => p.role !== "pending");
  const pushOff = await pushChoiceOff(
    service,
    orgId,
    people.filter((p) => p.has_login).map((p) => p.id),
    "push_supper_club",
  );
  return new Map(
    people
      .map((p): Recipient => ({
        id: p.id,
        email: p.email && p.email_supper_club ? p.email : null,
        push: p.has_login === true && !pushOff.has(p.id),
        name: greetingName(p.preferred_name, p.first_name),
      }))
      .filter((p) => p.email || p.push)
      .map((p) => [p.id, p]),
  );
}

/** First names by person, for host names. */
async function firstNames(service: Service, orgId: string, profileIds: string[]): Promise<Map<string, string>> {
  if (profileIds.length === 0) return new Map();
  const { data, error } = await service
    .from("profiles")
    .select("id, first_name, preferred_name")
    .eq("org_id", orgId)
    .in("id", profileIds);
  if (error) throw new Error("Failed to load Supper club names");
  return new Map((data ?? []).map((p) => [p.id, greetingName(p.preferred_name, p.first_name) ?? ""]));
}

/** Each party's people, for the parties named. */
async function partyPeople(service: Service, orgId: string, partyIds: string[]): Promise<Map<string, string[]>> {
  const byParty = new Map<string, string[]>();
  if (partyIds.length === 0) return byParty;
  const { data, error } = await service
    .from("supper_party_members")
    .select("party_id, profile_id")
    .eq("org_id", orgId)
    .in("party_id", partyIds);
  if (error) throw new Error("Failed to load Supper club parties");
  for (const row of data ?? []) byParty.set(row.party_id, [...(byParty.get(row.party_id) ?? []), row.profile_id]);
  return byParty;
}

type Brand = { orgName: string; accent: string };

interface Message {
  to: Recipient;
  groupId: string;
  push: SupperPushText;
  /** Absent where the notice has no email. */
  build?: (brand: Brand) => RenderedEmail;
}

/** When (epoch ms) the caller must be answered, and when the work after the answer must end. */
export interface SendDeadline {
  answerBy: number;
  stopBy: number;
}

// Time kept back from the pushes, so the people they don't reach can still be emailed before the answer.
const EMAIL_TIME_MS = 10_000;

/** With `deadline`, an email not sent by then counts as failed, so a slow provider can't hold up the answer. */
async function send(orgId: string, messages: Message[], deadline?: SendDeadline): Promise<Notified> {
  if (messages.length === 0) return NOTHING;
  let until = deadline?.answerBy;
  let branding: Awaited<ReturnType<typeof resolveEmailBranding>> | null = null;
  const people = messages.flatMap(({ to, groupId, push, build }): PushFirstPerson[] => {
    const address = build ? to.email : null;
    if (!to.push && !address) return [];
    return [
      {
        profileId: to.id,
        push: to.push ? supperPushNotice(to.id, groupId, push) : null,
        email: address
          ? async () => {
              try {
                const b = (branding ??= await resolveEmailBranding(orgId));
                if (until !== undefined && Date.now() >= until) throw OUT_OF_TIME;
                const email = build!({ orgName: b.orgName, accent: b.accent });
                const result = await sendEmail(
                  {
                    from: formatFromHeader(b.orgName, b.fromAddress),
                    to: address,
                    ...(b.replyTo ? { replyTo: b.replyTo } : {}),
                    subject: email.subject,
                    html: email.html,
                  },
                  { queue: { orgId, profileId: to.id }, until },
                );
                if (result.error) throw result.error;
                return result.queued ? "queued" : "sent";
              } catch (err) {
                logError("Failed to send a Supper club email", err, { ids: { org: orgId, profile: to.id } });
                return "failed";
              }
            }
          : null,
      },
    ];
  });
  if (people.length === 0) return NOTHING;
  const { result, followUp } = await sendPushFirst(orgId, people, {
    onPushError: (err) => logError("Pushes were not sent", err, { step: "push", ids: { org: orgId } }),
    ...(deadline && {
      answerByMs: Math.max(0, deadline.answerBy - EMAIL_TIME_MS - Date.now()),
      stopByMs: Math.max(0, deadline.stopBy - Date.now()),
    }),
  });
  return {
    result: { sent: result.told, failed: result.missed, ...(result.queued ? { queued: result.queued } : {}) },
    followUp: () => {
      until = deadline?.stopBy;
      return followUp();
    },
  };
}

function pageUrl(groupId: string): string {
  return `${siteConfig.url}/g/${groupId}/supper-club`;
}

/**
 * One notice per person whose tables changed. The push names their first
 * supper still to come; the email lists their suppers, dates and hosts. A
 * person with no supper is told only by push, that their table changed.
 */
export async function notifyTablesPublished(
  orgId: string,
  rotationId: string,
  profileIds: string[],
  now: Date = new Date(),
): Promise<Notified> {
  if (profileIds.length === 0) return NOTHING;
  const service = await createServiceClient();

  const { data: rotation, error: rotationError } = await service
    .from("supper_rotations")
    .select("id, group_id, title")
    .eq("org_id", orgId)
    .eq("id", rotationId)
    .eq("status", "published")
    .maybeSingle();
  if (rotationError) throw new Error("Failed to load the Supper club rotation");
  // An ended rotation tells nobody about its suppers any more.
  if (!rotation) return NOTHING;

  const to = await recipients(service, orgId, profileIds);
  if (to.size === 0) return NOTHING;

  const { data: memberships, error: membershipsError } = await service
    .from("supper_party_members")
    .select("party_id, profile_id")
    .eq("org_id", orgId)
    .eq("rotation_id", rotationId)
    .in("profile_id", [...to.keys()]);
  if (membershipsError) throw new Error("Failed to load Supper club parties");
  const partyOf = new Map((memberships ?? []).map((m) => [m.profile_id, m.party_id]));

  const { data: seats, error: seatsError } = await service
    .from("supper_seats")
    .select("table_id, party_id")
    .eq("org_id", orgId)
    .eq("rotation_id", rotationId)
    .is("left_at", null)
    .in("party_id", [...new Set(partyOf.values())]);
  if (seatsError) throw new Error("Failed to load Supper club seats");

  const tableIds = [...new Set((seats ?? []).map((s) => s.table_id))];
  const { data: suppers, error: suppersError } = tableIds.length
    ? await service
        .from("suppers")
        .select("id, table_id, starts_at, host_party_id")
        .eq("org_id", orgId)
        .in("table_id", tableIds)
        .order("starts_at")
    : { data: [], error: null };
  if (suppersError) throw new Error("Failed to load suppers");

  const hostParties = await partyPeople(service, orgId, [
    ...new Set((suppers ?? []).map((d) => d.host_party_id).filter((id): id is string => Boolean(id))),
  ]);
  const names = await firstNames(service, orgId, [...hostParties.values()].flat());
  const zone = await orgTimeZoneById(service, orgId);

  const hostNames = (hostPartyId: string | null) =>
    hostPartyId
      ? partyName((hostParties.get(hostPartyId) ?? []).map((id) => names.get(id) ?? "").filter(Boolean)) || null
      : null;

  const messages = [...to.values()].map((person): Message => {
    const party = partyOf.get(person.id);
    const tables = new Set((seats ?? []).filter((s) => s.party_id === party).map((s) => s.table_id));
    const mine = (suppers ?? []).filter((d) => tables.has(d.table_id));
    const next = mine.find((d) => Date.parse(d.starts_at) > now.getTime());
    return {
      to: person,
      groupId: rotation.group_id,
      push: yourTablePush(
        rotation.title,
        next ? { date: supperWhen(next.starts_at, zone), host: hostNames(next.host_party_id) } : null,
      ),
      ...(mine.length > 0
        ? {
            build: (brand: Brand) =>
              supperTablesEmail({
                ...brand,
                name: person.name,
                rotationTitle: rotation.title,
                suppers: mine.map((d) => ({
                  dateLabel: supperWhen(d.starts_at, zone),
                  hostNames: hostNames(d.host_party_id),
                })),
                pageUrl: pageUrl(rotation.group_id),
              }),
          }
        : {}),
    };
  });
  return send(orgId, messages);
}

/**
 * One notice per person at each moved supper's table, with the old and new
 * date. The person who moved it gets none.
 */
export async function notifySuppersMoved(
  orgId: string,
  moves: { supperId: string; oldStartsAt: string }[],
  actorId: string,
): Promise<Notified> {
  if (moves.length === 0) return NOTHING;
  const service = await createServiceClient();

  const { data: suppers, error: suppersError } = await service
    .from("suppers")
    .select("id, table_id, rotation_id, group_id, starts_at")
    .eq("org_id", orgId)
    .in(
      "id",
      moves.map((m) => m.supperId),
    );
  if (suppersError) throw new Error("Failed to load suppers");

  const rotationIds = [...new Set((suppers ?? []).map((d) => d.rotation_id))];
  const { data: rotations, error: rotationsError } = rotationIds.length
    ? await service
        .from("supper_rotations")
        .select("id, title")
        .eq("org_id", orgId)
        .eq("status", "published")
        .in("id", rotationIds)
    : { data: [], error: null };
  if (rotationsError) throw new Error("Failed to load Supper club rotations");
  // Only a running rotation's suppers: an ended rotation tells nobody any more.
  const titles = new Map((rotations ?? []).map((s) => [s.id, s.title]));

  const tableIds = [...new Set((suppers ?? []).map((d) => d.table_id))];
  const { data: seats, error: seatsError } = tableIds.length
    ? await service
        .from("supper_seats")
        .select("table_id, party_id")
        .eq("org_id", orgId)
        .is("left_at", null)
        .in("table_id", tableIds)
    : { data: [], error: null };
  if (seatsError) throw new Error("Failed to load Supper club seats");

  const people = await partyPeople(service, orgId, [...new Set((seats ?? []).map((s) => s.party_id))]);
  const to = await recipients(
    service,
    orgId,
    [...people.values()].flat().filter((id) => id !== actorId),
  );
  const zone = await orgTimeZoneById(service, orgId);

  const messages = (suppers ?? []).flatMap((d): Message[] => {
    const move = moves.find((m) => m.supperId === d.id);
    const rotationTitle = titles.get(d.rotation_id);
    if (!move || !rotationTitle || move.oldStartsAt === d.starts_at) return [];
    const atTable = (seats ?? []).filter((s) => s.table_id === d.table_id).flatMap((s) => people.get(s.party_id) ?? []);
    return atTable.flatMap((id) => {
      const person = to.get(id);
      if (!person) return [];
      const oldDate = supperWhen(move.oldStartsAt, zone);
      const newDate = supperWhen(d.starts_at, zone);
      return [
        {
          to: person,
          groupId: d.group_id,
          push: supperMovedPush(newDate, oldDate),
          build: (brand) =>
            supperMovedEmail({
              ...brand,
              name: person.name,
              rotationTitle,
              oldDateLabel: oldDate,
              newDateLabel: newDate,
              pageUrl: pageUrl(d.group_id),
            }),
        },
      ];
    });
  });
  return send(orgId, messages);
}

/**
 * The notices for a rotation date about to be deleted: one to each person at
 * each of its suppers, saying it's off, and none to the person deleting it.
 * Read before the delete, because the date's suppers go with it, and so do
 * the tables and seats of a rotation whose tables change each supper. Call
 * the answer once the delete is saved.
 */
export async function prepareDateDeletedEmails(
  orgId: string,
  dateId: string,
  actorId: string,
): Promise<() => Promise<Notified>> {
  const service = await createServiceClient();

  const { data: suppers, error: suppersError } = await service
    .from("suppers")
    .select("id, table_id, rotation_id, group_id, starts_at")
    .eq("org_id", orgId)
    .eq("rotation_date_id", dateId)
    .order("starts_at");
  if (suppersError) throw new Error("Failed to load suppers");
  if (!suppers?.length) return async () => NOTHING;

  const { data: rotation, error: rotationError } = await service
    .from("supper_rotations")
    .select("id, title")
    .eq("org_id", orgId)
    .eq("id", suppers[0].rotation_id)
    .eq("status", "published")
    .maybeSingle();
  if (rotationError) throw new Error("Failed to load the Supper club rotation");
  // An ended rotation tells nobody about its suppers any more.
  if (!rotation) return async () => NOTHING;

  const { data: seats, error: seatsError } = await service
    .from("supper_seats")
    .select("table_id, party_id")
    .eq("org_id", orgId)
    .is("left_at", null)
    .in("table_id", [...new Set(suppers.map((d) => d.table_id))]);
  if (seatsError) throw new Error("Failed to load Supper club seats");

  const people = await partyPeople(service, orgId, [...new Set((seats ?? []).map((s) => s.party_id))]);
  const to = await recipients(
    service,
    orgId,
    [...people.values()].flat().filter((id) => id !== actorId),
  );
  const zone = await orgTimeZoneById(service, orgId);

  const emailed = new Set<string>();
  const messages = suppers.flatMap((d): Message[] =>
    (seats ?? [])
      .filter((s) => s.table_id === d.table_id)
      .flatMap((s) => people.get(s.party_id) ?? [])
      .flatMap((id) => {
        const person = to.get(id);
        if (!person || emailed.has(id)) return [];
        emailed.add(id);
        const dateLabel = supperWhen(d.starts_at, zone);
        return [
          {
            to: person,
            groupId: d.group_id,
            push: supperOffPush(rotation.title, dateLabel),
            build: (brand) =>
              supperCancelledEmail({
                ...brand,
                name: person.name,
                rotationTitle: rotation.title,
                dateLabel,
                pageUrl: pageUrl(d.group_id),
              }),
          },
        ];
      }),
  );
  return () => send(orgId, messages);
}

/** What supper_rotation_delete() answers: the rotation that went, and who to tell why. */
export interface DeletedRotation {
  groupId: string;
  title: string;
  people: { profileId: string; notice: RotationOffNotice }[];
}

const LATE = "Out of time telling people about a deleted rotation";
// The sends stop at the deadline by themselves and then report; only a stalled read runs past this.
const LATE_GRACE_MS = 2_000;

/**
 * One notice per person a deleted rotation leaves with something off. The
 * deadline is required: the rows are gone, so a request cut off before it
 * answers would report a failed delete, and nobody could tell who was missed.
 */
export async function notifyRotationDeleted(
  orgId: string,
  deleted: DeletedRotation,
  deadline: SendDeadline,
): Promise<Notified> {
  if (deleted.people.length === 0) return NOTHING;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(LATE)), Math.max(0, deadline.answerBy - Date.now()) + LATE_GRACE_MS);
  });
  try {
    return await Promise.race([tellRotationDeleted(orgId, deleted, deadline), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function tellRotationDeleted(orgId: string, deleted: DeletedRotation, deadline: SendDeadline): Promise<Notified> {
  const service = await createServiceClient();
  const to = await recipients(
    service,
    orgId,
    deleted.people.map((p) => p.profileId),
  );
  const messages = deleted.people.flatMap(({ profileId, notice }): Message[] => {
    const person = to.get(profileId);
    if (!person) return [];
    return [
      {
        to: person,
        groupId: deleted.groupId,
        push: rotationOffPush(deleted.title, notice),
        build: (brand) =>
          rotationOffEmail({
            ...brand,
            name: person.name,
            rotationTitle: deleted.title,
            notice,
            pageUrl: pageUrl(deleted.groupId),
          }),
      },
    ];
  });
  // The caller has already heard that nobody was told, so a late read starts no send.
  if (Date.now() >= deadline.answerBy) throw new Error(LATE);
  return send(orgId, messages, deadline);
}
