// The two notices about family links, sent by send-announcement-pushes: someone
// asked, to the person they named as a parent or a child; and accepted, to the
// person who asked. The database owes one notice for each; each firing claims
// those still due through family_link_notices_claim(), which drops the ones
// that should no longer go and hands over the other person's name and the
// recipient's choices as they are at that moment.
//
// Push first. Only a request has an email: a person a push reaches on any
// phone gets none, and one it does not reach gets the email if they want
// email. Accepted goes by push or not at all. A notice is marked pushing before
// the push goes, so one whose result is unknown is never pushed again. A push
// the push service was never asked for, or refused outright, is tried again by
// a later firing unless an email stood in for it. An email the daily limit
// holds back is not stored: the notice waits, and the email is built again when
// it goes.
//
// Runs on the service key, so every call here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types.

import { type BrandingDefaults, formatFromHeader, resolveEmailBranding } from "./branding.ts";
import { familyRequestEmail } from "./email-html.ts";
import type { ExpoPusher, PushNotice, PushOutcome, UndeliveredPush } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import { familyRequestIdempotencyKey } from "./resend.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/** Notices claimed at a time, so a firing that is cut off holds few of them. */
export const FAMILY_NOTICE_PAGE = 50;
/** No email is started with less of the firing left than one send can take. */
const EMAIL_MARGIN_MS = 20_000;

type QueryError = { message: string } | null;

/** One notice family_link_notices_claim() handed this firing. */
export interface FamilyNotice {
  id: string;
  kind: "asked" | "accepted";
  recipient_id: string;
  email: string | null;
  push_on: boolean;
  /** Always false unless the notice is a request. */
  email_on: boolean;
  /** False once a push went, or may have. */
  can_push: boolean;
  /** Its email waited for the daily limit. */
  waited: boolean;
  /** What the recipient is to the person who asked; null unless the notice is a request. */
  recipient_is: "parent" | "child" | null;
  /** The other person: who asked, or who accepted. */
  person_first_name: string | null;
  person_last_name: string | null;
  person_preferred_name: string | null;
  person_suffix: string | null;
}

/** The slice of the Supabase client this module needs. */
export interface FamilyNoticesClient {
  rpc(fn: string, args: { _org_id: string } & Record<string, unknown>): PromiseLike<{ data: unknown; error: QueryError }>;
}

/** One request's email, as a finished Resend request body. */
export type FamilyEmailBuilder = (notice: FamilyNotice & { email: string }) => Record<string, unknown>;

export interface FamilySend {
  payload: Record<string, unknown>;
  refId: string;
  idempotencyKey: string;
}

export interface FamilyNoticesDeps {
  now: Date;
  pusher: Pick<ExpoPusher, "pushEach">;
  remainingMs: () => number;
  email: (org: Org) => FamilyEmailBuilder;
  send: (email: FamilySend) => Promise<SendOutcome>;
}

export interface FamilyNoticesSummary {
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
export interface FamilyNoticesRun {
  summary: FamilyNoticesSummary;
  /** Applies the email rule to each of these notices that is a request; an accepted one has no email. */
  settleLate(undelivered: readonly UndeliveredPush[]): Promise<void>;
}

const NO_NAME = "Someone";

/** The other person: the first name they go by, their last name and their suffix. */
export function familyPersonName(notice: FamilyNotice): string {
  const first = notice.person_preferred_name?.trim() || notice.person_first_name?.trim();
  const last = notice.person_last_name?.trim();
  if (!first && !last) return NO_NAME;
  return [first, last, notice.person_suffix?.trim()].filter(Boolean).join(" ");
}

export function familyPush(notice: FamilyNotice): PushNotice {
  const name = familyPersonName(notice);
  return {
    profileId: notice.recipient_id,
    title: notice.kind === "asked" ? `${name} added you as family` : `${name} accepted`,
    body: notice.kind === "asked" ? "Open two42 to accept or decline." : "You now show as family on each other's entries.",
    data: { kind: "family_request" },
  };
}

/** Per church, the Resend request body for one request's email, in the church's branding. */
export function familyRequestEmails(org: Org, defaults: BrandingDefaults, siteUrl: string): FamilyEmailBuilder {
  const branding = resolveEmailBranding(org.branding, defaults, org.id, org.org_email_domains[0] ?? null);
  return (notice) => {
    const email = familyRequestEmail({
      orgName: branding.orgName,
      accent: branding.accent,
      name: familyPersonName(notice),
      recipientIs: notice.recipient_is === "parent" ? "parent" : "child",
      familyUrl: `${siteUrl}/profile#family`,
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

/** What became of one notice. */
interface Settled {
  state: State;
  emailAfter?: Date;
  /** Left for a later firing, so this one must not claim it again. */
  later?: boolean;
}

export async function runFamilyNotices(
  supabase: FamilyNoticesClient,
  orgs: Org[],
  deps: FamilyNoticesDeps,
): Promise<FamilyNoticesRun> {
  let emailsSent = 0;
  let emailsWaiting = 0;
  // Resend's quota and rate limit are the whole platform's, so each holds for every church.
  let quotaReached = false;
  let rateLimited = false;
  const pushed = new Map<PushNotice, { org: Org; notice: FamilyNotice }>();

  const callFor = (org: Org) => async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.rpc(fn, { ...args, _org_id: org.id });
    if (error) logError("family notices call failed", error, { step: fn, ids: { org: org.id } });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  const markFor = (org: Org) => (ids: string[], state: State, emailAfter?: Date) =>
    callFor(org)("family_link_notices_mark", {
      _ids: ids,
      _state: state,
      _email_after: emailAfter?.toISOString() ?? null,
    });

  // The kind is checked here too, so no answer of the claim can make an email of an accepted one.
  const addressOf = (notice: FamilyNotice) =>
    (notice.kind === "asked" && notice.email_on && notice.email?.trim()) || null;

  /** Emails a person who was asked if they want it and have an address. `pushTried`: a push went, or may have. */
  async function emailRule(org: Org, notice: FamilyNotice, pushTried: boolean): Promise<Settled> {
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
        payload: deps.email(org)({ ...notice, email }),
        refId: notice.recipient_id,
        idempotencyKey: familyRequestIdempotencyKey({ noticeId: notice.id }),
      });
    } catch (err) {
      logError("family notice email failed", err, {
        ids: { org: org.id, notice: notice.id, profile: notice.recipient_id },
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
        const notices = await call<FamilyNotice[] | null>("family_link_notices_claim", {
          _limit: FAMILY_NOTICE_PAGE,
          _skip: later,
        }) ?? [];
        if (notices.length === 0) break;

        const toPush = notices.filter((n) => n.can_push && n.push_on);
        const outcomeOf = new Map<FamilyNotice, PushOutcome>();
        const pushOf = new Map<FamilyNotice, PushNotice>();
        if (toPush.length > 0) {
          // Before the push: one that stops here must never be pushed again.
          await mark(toPush.map((n) => n.id), "pushing");
          const pushes = toPush.map(familyPush);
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
        const settle = (notice: FamilyNotice, settled: Settled) => {
          const key = `${settled.state} ${settled.emailAfter?.toISOString() ?? ""}`;
          const group = byState.get(key) ?? { state: settled.state, emailAfter: settled.emailAfter, ids: [] };
          group.ids.push(notice.id);
          byState.set(key, group);
          if (settled.later) later.push(notice.id);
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
            // Without an address this settles as none, which is every other outcome of an accepted one.
            const pushTried = outcome !== undefined && outcome !== "unsent" && outcome !== "refused";
            const settled = await emailRule(org, notice, pushTried);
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
  const summary: FamilyNoticesSummary = {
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
          await markFor(org)([notice.id], settled.state, settled.emailAfter);
        } catch (err) {
          summary.failedItems.push({
            org: org.id,
            item: notice.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      summary.emailsSent = emailsSent;
      summary.emailsWaiting = emailsWaiting;
    },
  };
}
