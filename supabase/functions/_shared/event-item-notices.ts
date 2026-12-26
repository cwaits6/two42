// The notice to a person a host put down for an item on an event's list, sent
// by send-announcement-pushes. The database owes one notice for each
// assignment; each firing claims those still due through
// event_item_notices_claim(), which drops the ones that should no longer go
// and hands over the item, the date and the person's choices as they are at
// that moment.
//
// Push first: a person a push reaches on any phone gets no email. A notice is
// marked pushing before the push goes, so one whose result is unknown is never
// pushed again and gets the email, if the person wants email. So does one whose
// push the push service was never asked for or refused outright; without email,
// that push is tried again by a later firing. Once an email has been tried and
// not confirmed it may have gone, so no push follows it. An email the daily
// limit holds back is not stored: the notice waits, and the email is built
// again from the date as it is when it goes.
//
// Runs on the service key, so every call here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types.

import { type BrandingDefaults, formatFromHeader, resolveEmailBranding } from "./branding.ts";
import { eventItemEmail } from "./email-html.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice, PushOutcome, UndeliveredPush } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import { eventItemIdempotencyKey } from "./resend.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/** Notices claimed at a time, so a firing that is cut off holds few of them. */
export const ITEM_NOTICE_PAGE = 50;
/** No email is started with less of the firing left than one send can take. */
const EMAIL_MARGIN_MS = 20_000;

type QueryError = { message: string } | null;

/** One notice event_item_notices_claim() handed this firing. */
export interface ItemNotice {
  signup_id: string;
  recipient_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  push_on: boolean;
  email_on: boolean;
  /** False once a push went, or may have. */
  can_push: boolean;
  /** Its email waited for the daily limit. */
  waited: boolean;
  /** All three are null when the host's account is gone. */
  host_first_name: string | null;
  host_last_name: string | null;
  host_preferred_name: string | null;
  /** The item's name, as the date shows it. */
  item: string;
  /** The series, or the one-time event. */
  event_id: string;
  group_id: string;
  occurrence_date: string;
  title: string;
  location: string | null;
  starts_at: string;
  ends_at: string;
  /** The date's own row, when it was edited on its own. */
  date_event_id: string | null;
  repeats: boolean;
}

/** The slice of the Supabase client this module needs. */
export interface ItemNoticesClient {
  rpc(fn: string, args: { _org_id: string } & Record<string, unknown>): PromiseLike<{ data: unknown; error: QueryError }>;
}

/** One notice's email, as a finished Resend request body. */
export type ItemNoticeEmailBuilder = (
  notice: ItemNotice & { email: string },
  eventUrl: string,
) => Record<string, unknown>;

export interface ItemNoticeSend {
  payload: Record<string, unknown>;
  refId: string;
  idempotencyKey: string;
}

export interface ItemNoticesDeps {
  now: Date;
  pusher: Pick<ExpoPusher, "pushEach">;
  remainingMs: () => number;
  siteUrl: string;
  email: (org: Org) => ItemNoticeEmailBuilder;
  send: (email: ItemNoticeSend) => Promise<SendOutcome>;
  /** The time now, read before each send: a firing can run past a date's end. */
  clock?: () => number;
}

export interface ItemNoticesSummary {
  orgs: number;
  /** People told in this firing, by push or by email. */
  notices: number;
  emailsSent: number;
  /** Emails left to wait for the daily limit in this firing. */
  emailsWaiting: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** What a run sent, and what to do about a push whose receipt says it reached nobody. */
export interface ItemNoticesRun {
  summary: ItemNoticesSummary;
  /** Applies the email rule to each of these notices. */
  settleLate(undelivered: readonly UndeliveredPush[]): Promise<void>;
}

const NO_HOST = "A host";

/** The host as the push names them: the first name they go by. */
export function itemHostFirstName(notice: ItemNotice): string {
  return notice.host_preferred_name?.trim() || notice.host_first_name?.trim() || NO_HOST;
}

/** The host as the email names them: the first name they go by, and their last name. */
export function itemHostName(notice: ItemNotice): string {
  const first = notice.host_preferred_name?.trim() || notice.host_first_name?.trim();
  return [first, notice.host_last_name?.trim()].filter(Boolean).join(" ") || NO_HOST;
}

/** The event's page on the notice's date, for the push and for the email's link alike. */
export function itemNoticeTarget(notice: ItemNotice): { path: string; data: PushNotice["data"] } {
  const eventId = notice.date_event_id ?? notice.event_id;
  const occurrence = notice.repeats && !notice.date_event_id ? new Date(notice.starts_at).toISOString() : null;
  return {
    path: `/g/${notice.group_id}/calendar/${eventId}${occurrence ? `?occurrence=${encodeURIComponent(occurrence)}` : ""}`,
    // A kind installed apps already open.
    data: { kind: "event_reminder", groupId: notice.group_id, eventId, ...(occurrence ? { occurrence } : {}) },
  };
}

export function itemNoticePush(notice: ItemNotice, timeZone: string): PushNotice {
  return {
    profileId: notice.recipient_id,
    title: notice.title,
    body: `${itemHostFirstName(notice)} put you down for ${notice.item} on ${formatReminderDate(notice.starts_at, timeZone)}.`,
    data: itemNoticeTarget(notice).data,
  };
}

/** Per church, the Resend request body for one notice's email, in the church's branding. */
export function itemNoticeEmails(org: Org, defaults: BrandingDefaults, siteUrl: string): ItemNoticeEmailBuilder {
  const branding = resolveEmailBranding(org.branding, defaults, org.id, org.org_email_domains[0] ?? null);
  return (notice, eventUrl) => {
    const email = eventItemEmail({
      orgName: branding.orgName,
      accent: branding.accent,
      hostName: itemHostName(notice),
      item: notice.item,
      title: notice.title,
      dateLabel: formatReminderDate(notice.starts_at, org.timezone),
      location: notice.location,
      eventUrl,
      settingsUrl: `${siteUrl}/settings`,
    });
    // Raw REST body, so the Reply-To field is snake_case `reply_to`.
    return {
      from: formatFromHeader(branding.orgName, branding.fromAddress),
      to: notice.email,
      subject: email.subject,
      html: email.html,
      ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
    };
  };
}

type State = "due" | "pushing" | "pushed" | "no_push" | "waiting" | "emailed" | "none";

/** What the email rule made of one notice. */
interface Settled {
  state: State;
  emailAfter?: Date;
  /** Left for a later firing, so this one must not claim it again. */
  later?: boolean;
}

export async function runEventItemNotices(
  supabase: ItemNoticesClient,
  orgs: Org[],
  deps: ItemNoticesDeps,
): Promise<ItemNoticesRun> {
  let emailsSent = 0;
  let emailsWaiting = 0;
  // Resend's quota and rate limit are the whole platform's, so each holds for every church.
  let quotaReached = false;
  let rateLimited = false;
  const pushed = new Map<PushNotice, { org: Org; notice: ItemNotice }>();
  const clock = deps.clock ?? Date.now;
  const ended = (notice: ItemNotice) => Date.parse(notice.ends_at) <= clock();

  const callFor = (org: Org) => async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.rpc(fn, { ...args, _org_id: org.id });
    if (error) logError("event item notices call failed", error, { step: fn, ids: { org: org.id } });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  const markFor = (org: Org) => (ids: string[], state: State, emailAfter?: Date) =>
    callFor(org)("event_item_notices_mark", {
      _signup_ids: ids,
      _state: state,
      _email_after: emailAfter?.toISOString() ?? null,
    });

  const addressOf = (notice: ItemNotice) => (notice.email_on && notice.email?.trim()) || null;

  /** Emails the person if they want it and have an address. `pushTried`: a push went, or may have. */
  async function emailRule(org: Org, notice: ItemNotice, pushTried: boolean): Promise<Settled> {
    if (ended(notice)) return { state: "none" };
    const email = addressOf(notice);
    if (!email) return { state: "none" };
    const waitForReset = (): Settled => {
      emailsWaiting++;
      // Later: a firing that crosses the reset must not claim it again.
      return { state: "waiting", emailAfter: nextQuotaReset(deps.now), later: true };
    };
    const handBack = (mayHaveGone = false): Settled =>
      notice.waited
        ? { state: "waiting", emailAfter: deps.now, later: true }
        : { state: mayHaveGone || pushTried || !notice.can_push ? "no_push" : "due", later: true };
    if (quotaReached) return waitForReset();
    if (rateLimited || deps.remainingMs() <= EMAIL_MARGIN_MS) return handBack();
    let outcome: SendOutcome;
    try {
      outcome = await deps.send({
        payload: deps.email(org)({ ...notice, email }, `${deps.siteUrl}${itemNoticeTarget(notice).path}`),
        refId: notice.recipient_id,
        idempotencyKey: eventItemIdempotencyKey({ signupId: notice.signup_id }),
      });
    } catch (err) {
      logError("event item notice email failed", err, {
        ids: { org: org.id, signup: notice.signup_id, profile: notice.recipient_id },
      });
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
    const mark = markFor(org);
    const itemFailures: ItemFailure[] = [];
    let sent = 0;
    const reported = new Set<string>();
    // Once per church and error, however many notices it held up.
    const fail = (step: string, err: unknown) => {
      const error = err instanceof Error ? err.message : String(err);
      if (reported.has(error)) return;
      reported.add(error);
      itemFailures.push({ item: step, error });
    };
    // Left for a later firing: claimed again at once, they would only come to the same.
    const later: string[] = [];
    try {
      for (;;) {
        if (deps.remainingMs() <= 0) break;
        const notices = await call<ItemNotice[] | null>("event_item_notices_claim", {
          _limit: ITEM_NOTICE_PAGE,
          _skip: later,
        }) ?? [];
        if (notices.length === 0) break;

        const toPush = notices.filter((n) => n.can_push && n.push_on && !ended(n));
        const outcomeOf = new Map<ItemNotice, PushOutcome>();
        const pushOf = new Map<ItemNotice, PushNotice>();
        if (toPush.length > 0) {
          // Before the push: one that stops here must never be pushed again.
          await mark(toPush.map((n) => n.signup_id), "pushing");
          const pushes = toPush.map((n) => itemNoticePush(n, org.timezone));
          let outcomes: PushOutcome[];
          try {
            outcomes = await deps.pusher.pushEach(org.id, null, pushes);
          } catch (err) {
            // Thrown before anything was sent: the phones could not be read.
            fail("push", err);
            outcomes = toPush.map(() => "unsent");
          }
          toPush.forEach((notice, i) => {
            outcomeOf.set(notice, outcomes[i]);
            pushOf.set(notice, pushes[i]);
          });
        }

        const byState = new Map<string, { state: State; emailAfter?: Date; ids: string[] }>();
        const settle = (notice: ItemNotice, settled: Settled) => {
          const key = `${settled.state} ${settled.emailAfter?.toISOString() ?? ""}`;
          const group = byState.get(key) ?? { state: settled.state, emailAfter: settled.emailAfter, ids: [] };
          group.ids.push(notice.signup_id);
          byState.set(key, group);
          if (settled.later) later.push(notice.signup_id);
        };
        for (const notice of notices) {
          const outcome = outcomeOf.get(notice);
          if (outcome === "reached") {
            pushed.set(pushOf.get(notice)!, { org, notice });
            settle(notice, { state: "pushed" });
            sent++;
          } else if ((outcome === "unsent" || outcome === "refused") && !addressOf(notice)) {
            // No push left and no email can stand in for it, so the push is tried again.
            settle(notice, { state: "due", later: true });
          } else {
            // An unsent push took none of their phones: the email goes, as for a refused one.
            const settled = await emailRule(org, notice, outcome !== undefined && outcome !== "unsent");
            if (settled.state === "emailed") sent++;
            settle(notice, settled);
          }
        }
        // A mark that fails leaves the row claimed or pushing. A later firing
        // takes it once it is stale and never pushes it again; the idempotency
        // key keeps Resend from sending its email twice within its 24 hours.
        for (const { state, emailAfter, ids } of byState.values()) await mark(ids, state, emailAfter);
      }
    } catch (err) {
      // The name of the call is in the message; no page can follow a failed one.
      fail("notices", err);
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const totals = summarize(results);
  const summary: ItemNoticesSummary = {
    orgs: totals.orgs,
    notices: totals.emailsSent,
    emailsSent,
    emailsWaiting,
    failed: totals.failed,
    failedItems: totals.failedItems,
  };
  return {
    summary,
    async settleLate(undelivered) {
      for (const { notice: push } of undelivered) {
        const late = pushed.get(push);
        if (!late) continue;
        const { org, notice } = late;
        try {
          const settled = await emailRule(org, notice, true);
          if (settled.state !== "emailed") summary.notices--;
          await markFor(org)([notice.signup_id], settled.state, settled.emailAfter);
        } catch (err) {
          summary.failedItems.push({
            org: org.id,
            item: notice.signup_id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      summary.emailsSent = emailsSent;
      summary.emailsWaiting = emailsWaiting;
    },
  };
}
