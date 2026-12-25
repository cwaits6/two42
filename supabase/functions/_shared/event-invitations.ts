// The invitation to a new event: the one message that tells each member of the
// event's group about it, sent by send-announcement-pushes. The database starts
// an invitation when an event is added with "Tell the group" on; each firing
// claims the people still due through event_invitation_claim(), which fixes the
// list on its first call and hands over the event and each person's choices as
// they are at that moment.
//
// Push first: a person a push reaches on any phone gets no email. A person is
// marked pushing before the push goes, so one whose result is unknown is never
// pushed again and gets the email, if they want email. So does one whose push
// the push service was never asked for or refused outright; without email, that
// push is tried again by a later firing. Once an email has been tried and not
// confirmed it may have gone, so no push follows it. An email the daily limit
// holds back is not stored: the person waits, and the email is built again from
// the event as it is when it goes.
//
// Nothing here reads or writes who added the event, who else was told, or the
// event's meeting link or passcode.
//
// Runs on the service key, so every call here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types.

import { type InvitedToo, invitationPushBody, invitationPushTitle } from "./event-invitation-text.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice, PushOutcome, UndeliveredPush } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import { eventInvitationIdempotencyKey } from "./resend.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/** People claimed at a time, so a firing that is cut off holds few of them. */
export const INVITATION_PAGE = 50;
/** No email is started with less of the firing left than one send can take. */
const EMAIL_MARGIN_MS = 20_000;

type QueryError = { message: string } | null;

/** The event's first date as it is when the invitation goes. */
export interface InvitationEvent {
  id: string;
  group_id: string;
  group_name: string | null;
  title: string;
  location: string | null;
  starts_at: string;
  /** The first date's own row, when it was edited on its own. */
  date_event_id: string | null;
  /** The event asks for RSVPs and its reply-by date, if any, is still to come. */
  asks: boolean;
  reply_by: string | null;
  recurrence_frequency: string | null;
  recurrence_interval: number | null;
}

/** One person event_invitation_claim() handed this firing. */
export interface InvitationPerson {
  profile_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  push_on: boolean;
  email_on: boolean;
  /** False once a push went, or may have. */
  can_push: boolean;
  /** Their email waited for the daily limit. */
  waited: boolean;
  /** People of their household without an account who have no answer. */
  about: InvitedToo[];
}

interface Claim {
  event: InvitationEvent;
  people: InvitationPerson[];
}

/** The slice of the Supabase client this module needs. */
export interface EventInvitationsClient {
  rpc(fn: string, args: { _org_id: string } & Record<string, unknown>): PromiseLike<{ data: unknown; error: QueryError }>;
}

/** One person's email, as a finished Resend request body. */
export type InvitationEmailBuilder = (
  event: InvitationEvent,
  person: InvitationPerson & { email: string },
  eventUrl: string,
) => Record<string, unknown>;

export interface InvitationSend {
  payload: Record<string, unknown>;
  refId: string;
  idempotencyKey: string;
}

export interface EventInvitationsDeps {
  now: Date;
  pusher: Pick<ExpoPusher, "pushEach">;
  remainingMs: () => number;
  siteUrl: string;
  email: (org: Org) => InvitationEmailBuilder;
  send: (email: InvitationSend) => Promise<SendOutcome>;
  /** The time now, read before each send: a firing can run past an event's start. */
  clock?: () => number;
}

export interface EventInvitationsSummary {
  orgs: number;
  /** People told in this firing, by push or by email. */
  invitations: number;
  emailsSent: number;
  /** Emails left to wait for the daily limit in this firing. */
  emailsWaiting: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** What a run sent, and what to do about a push whose receipt says it reached nobody. */
export interface EventInvitationsRun {
  summary: EventInvitationsSummary;
  /** Applies the email rule to each of these people. */
  settleLate(undelivered: readonly UndeliveredPush[]): Promise<void>;
}

/** The page of the first date, for the push and for the email's links alike. */
export function invitationTarget(event: InvitationEvent): { path: string; data: PushNotice["data"] } {
  const eventId = event.date_event_id ?? event.id;
  const occurrence = event.recurrence_frequency && !event.date_event_id ? new Date(event.starts_at).toISOString() : null;
  return {
    path: `/g/${event.group_id}/calendar/${eventId}${occurrence ? `?occurrence=${encodeURIComponent(occurrence)}` : ""}`,
    // A kind installed apps already open. It carries no answer.
    data: { kind: "event_reminder", groupId: event.group_id, eventId, ...(occurrence ? { occurrence } : {}) },
  };
}

export function invitationPush(event: InvitationEvent, person: InvitationPerson, timeZone: string): PushNotice {
  return {
    profileId: person.profile_id,
    title: invitationPushTitle(event.title),
    body: invitationPushBody({
      when: formatReminderDate(event.starts_at, timeZone),
      place: event.location,
      repeats: event.recurrence_frequency !== null,
      replyBy: event.reply_by ? formatReminderDate(event.reply_by, timeZone) : null,
      about: person.about,
    }),
    data: invitationTarget(event).data,
  };
}

type State = "due" | "pushing" | "pushed" | "no_push" | "waiting" | "emailed" | "none" | "lapsed";

/** What the email rule made of one person. */
interface Settled {
  state: State;
  emailAfter?: Date;
  /** Left for a later firing, so this one must not claim them again. */
  later?: boolean;
}

export async function runEventInvitations(
  supabase: EventInvitationsClient,
  orgs: Org[],
  deps: EventInvitationsDeps,
): Promise<EventInvitationsRun> {
  let emailsSent = 0;
  let emailsWaiting = 0;
  // Resend's quota and rate limit are the whole platform's, so each holds for every church.
  let quotaReached = false;
  let rateLimited = false;
  const pushed = new Map<PushNotice, { org: Org; event: InvitationEvent; person: InvitationPerson }>();
  const clock = deps.clock ?? Date.now;
  const started = (event: InvitationEvent) => Date.parse(event.starts_at) <= clock();

  const callFor = (org: Org) => async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.rpc(fn, { ...args, _org_id: org.id });
    if (error) logError("event invitations call failed", error, { step: fn, ids: { org: org.id } });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  const addressOf = (person: InvitationPerson) => (person.email_on && person.email?.trim()) || null;

  /** Emails the person if they want it and have an address. `pushTried`: a push went, or may have. */
  async function emailRule(org: Org, event: InvitationEvent, person: InvitationPerson, pushTried: boolean): Promise<Settled> {
    if (started(event)) return { state: "lapsed" };
    const email = addressOf(person);
    if (!email) return { state: "none" };
    const waitForReset = (): Settled => {
      emailsWaiting++;
      // Later: a firing that crosses the reset must not claim them again.
      return { state: "waiting", emailAfter: nextQuotaReset(deps.now), later: true };
    };
    const handBack = (mayHaveGone = false): Settled =>
      person.waited
        ? { state: "waiting", emailAfter: deps.now, later: true }
        : { state: mayHaveGone || pushTried || !person.can_push ? "no_push" : "due", later: true };
    if (quotaReached) return waitForReset();
    if (rateLimited || deps.remainingMs() <= EMAIL_MARGIN_MS) return handBack();
    let outcome: SendOutcome;
    try {
      outcome = await deps.send({
        payload: deps.email(org)(event, { ...person, email }, `${deps.siteUrl}${invitationTarget(event).path}`),
        refId: person.profile_id,
        idempotencyKey: eventInvitationIdempotencyKey({ eventId: event.id, profileId: person.profile_id }),
      });
    } catch (err) {
      logError("event invitation email failed", err, { ids: { org: org.id, event: event.id, profile: person.profile_id } });
      outcome = "retry";
    }
    if (outcome === "sent") {
      emailsSent++;
      return { state: "emailed" };
    }
    if (outcome === "quota") {
      quotaReached = true;
      return waitForReset();
    }
    if (outcome === "rate_limited") {
      rateLimited = true;
      return handBack();
    }
    return handBack(true);
  }

  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const call = callFor(org);
    const itemFailures: ItemFailure[] = [];
    let sent = 0;
    if (deps.remainingMs() <= 0) return { sent, sendFailures: 0 };

    const mark = (eventId: string, ids: string[], state: State, emailAfter?: Date) =>
      call("event_invitation_mark", {
        _event_id: eventId,
        _profile_ids: ids,
        _state: state,
        _email_after: emailAfter?.toISOString() ?? null,
      });

    const events = await call<string[] | null>("event_invitations_open", {}) ?? [];
    for (const eventId of events) {
      const reported = new Set<string>();
      // Once per event and error, however many people it held up.
      const fail = (err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        if (reported.has(error)) return;
        reported.add(error);
        itemFailures.push({ item: eventId, error });
      };
      // Left for a later firing: claimed again at once, they would only come to the same.
      const later: string[] = [];
      try {
        for (;;) {
          if (deps.remainingMs() <= 0) break;
          const claim = await call<Claim | null>("event_invitation_claim", {
            _event_id: eventId,
            _limit: INVITATION_PAGE,
            _skip_profiles: later,
          });
          if (!claim || claim.people.length === 0) break;
          const { event, people } = claim;

          const toPush = started(event) ? [] : people.filter((p) => p.can_push && p.push_on);
          const outcomeOf = new Map<InvitationPerson, PushOutcome>();
          const noticeOf = new Map<InvitationPerson, PushNotice>();
          if (toPush.length > 0) {
            // Before the push: one that stops here must never be pushed again.
            await mark(eventId, toPush.map((p) => p.profile_id), "pushing");
            const notices = toPush.map((p) => invitationPush(event, p, org.timezone));
            let outcomes: PushOutcome[];
            try {
              outcomes = await deps.pusher.pushEach(org.id, null, notices);
            } catch (err) {
              // Thrown before anything was sent: the phones could not be read.
              fail(err);
              outcomes = toPush.map(() => "unsent");
            }
            toPush.forEach((person, i) => {
              outcomeOf.set(person, outcomes[i]);
              noticeOf.set(person, notices[i]);
            });
          }

          const byState = new Map<string, { state: State; emailAfter?: Date; ids: string[] }>();
          const settle = (person: InvitationPerson, settled: Settled) => {
            const key = `${settled.state} ${settled.emailAfter?.toISOString() ?? ""}`;
            const group = byState.get(key) ?? { state: settled.state, emailAfter: settled.emailAfter, ids: [] };
            group.ids.push(person.profile_id);
            byState.set(key, group);
            if (settled.later) later.push(person.profile_id);
          };
          for (const person of people) {
            const outcome = outcomeOf.get(person);
            if (outcome === "reached") {
              pushed.set(noticeOf.get(person)!, { org, event, person });
              settle(person, { state: "pushed" });
              sent++;
            } else if (outcome === "unsent" && !addressOf(person)) {
              // No push left and no email can stand in for it, so the push is tried again.
              settle(person, { state: "due", later: true });
            } else {
              // An unsent push took none of their phones: the email goes, as for a refused one.
              const settled = await emailRule(org, event, person, outcome !== undefined && outcome !== "unsent");
              if (settled.state === "emailed") sent++;
              settle(person, settled);
            }
          }
          // A mark that fails leaves the row claimed or pushing. A later firing
          // takes it once it is stale and never pushes it again; the idempotency
          // key keeps Resend from sending its email twice within its 24 hours.
          for (const { state, emailAfter, ids } of byState.values()) await mark(eventId, ids, state, emailAfter);
        }
      } catch (err) {
        fail(err);
      }
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const totals = summarize(results);
  const summary: EventInvitationsSummary = {
    orgs: totals.orgs,
    invitations: totals.emailsSent,
    emailsSent,
    emailsWaiting,
    failed: totals.failed,
    failedItems: totals.failedItems,
  };
  return {
    summary,
    async settleLate(undelivered) {
      for (const { notice } of undelivered) {
        const late = pushed.get(notice);
        if (!late) continue;
        const { org, event, person } = late;
        try {
          const settled = await emailRule(org, event, person, true);
          if (settled.state !== "emailed") summary.invitations--;
          await callFor(org)("event_invitation_mark", {
            _event_id: event.id,
            _profile_ids: [person.profile_id],
            _state: settled.state,
            _email_after: settled.emailAfter?.toISOString() ?? null,
          });
        } catch (err) {
          summary.failedItems.push({ org: org.id, item: event.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      summary.emailsSent = emailsSent;
      summary.emailsWaiting = emailsWaiting;
    },
  };
}
