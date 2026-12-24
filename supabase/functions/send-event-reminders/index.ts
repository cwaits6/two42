// Supabase Edge Function: send-event-reminders
//
// The pg_cron entry is defined in migrations (not here, so it survives a
// point-in-time restore or self-host from this repo):
// "send-event-reminders-daily" ({"mode":"dates"}), at 15:00, 16:00 and 17:00
// UTC, scheduled by supabase/migrations/20261117000000_event_reminder_choices.sql.
//
// For each event date that is due it reminds the people who replied Yes or
// Maybe, asks the people who have not answered, and tells a household about
// someone without an account who has not. Each goes by push, or by email when
// no push reached the person (_shared/event-reminders.ts, _shared/expo-push.ts).
// event_reminder_passes / event_reminder_sends keep a rerun from sending
// anything twice: the first firing sends, and the other two finish what a
// failed or cut-off firing left.
//
// Then it sends each host who chose Once a day one summary of the answers to
// their events since the last one, the same way (_shared/event-answer-notices.ts).
//
// A body that names no mode, or any other mode, is refused with 400 and sends
// nothing.
//
// Runs with the service key (BYPASSRLS), so tenant isolation lives in the
// query text: iterates every active organization and filters each query on
// org_id explicitly.

// Pinned exactly: deno.lock's integrity entry only governs CI, while
// `supabase functions deploy` re-resolves this URL through its own bundler —
// so the version must live in the specifier itself. Matches what the app's
// package-lock.json resolves for ^2.103.3; bump both together (no Renovate
// rule covers this URL).
import { createClient } from "npm:@supabase/supabase-js@2.110.9";
import { serviceKeyCallerOnly } from "../_shared/caller-auth.ts";
import {
  formatFromHeader,
  parseAddress,
  resolveEmailBranding,
} from "../_shared/branding.ts";
import { answerEmails } from "../_shared/event-answer-email.ts";
import { type AnswerNoticesClient, runDailyAnswerNotices } from "../_shared/event-answer-notices.ts";
import { cycleStart } from "../_shared/event-reminder-due.ts";
import { noticeExpiry, renderNotice } from "../_shared/event-notice-email.ts";
import {
  type EventNotice,
  type EventRemindersClient,
  runEventReminders,
  runsDatesMode,
} from "../_shared/event-reminders.ts";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { type KeepClient, type QuotaGate, sendOrKeep } from "../_shared/email-queue.ts";
import { eventNoticeIdempotencyKey } from "../_shared/resend.ts";
import { listActiveOrgs, type Org, type OrgListClient } from "../_shared/orgs.ts";
import { logError, logInfo } from "../_shared/log.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();

// The one place the service client is constructed. ReturnType of this
// CONCRETE zero-arg factory binds createClient's generics at the real call —
// unlike ReturnType<typeof createClient> (the unbound generic function),
// which resolves them to a different, incompatible instantiation; that is why
// this file once kept a hand-written SupabaseClient<any, "public", any> alias.
// Bound through the factory, the type tracks whatever the pinned 2.110.9
// call actually returns, so a version bump no longer needs the ALIAS
// re-derived — but the OrgListClient cast in Deno.serve still does (see its
// TS2589 note), and the pin still has to move in lockstep with
// package-lock.json. Mirrored byte-for-byte in send-serving-reminders.
function createServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
}
type ServiceClient = ReturnType<typeof createServiceClient>;
// The app's one canonical host — the origin of every link in this mail. The
// non-prefixed twin of NEXT_PUBLIC_SITE_URL (Deno cannot read Next's env).
const SITE_URL = Deno.env.get("SITE_URL") || "https://two42.io";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") || "two42 <noreply@two42.io>";
const APP_NAME = Deno.env.get("APP_NAME") || "two42";
const BRAND_COLOR = Deno.env.get("BRAND_COLOR") || "#B85C38";

// The platform From: address — the fallback for every org without a
// verified org_email_domains row whose domain passes the SENDING_DOMAIN gate
// in _shared/branding.ts. Mirrors lib/email/identity.ts.
const PLATFORM_ADDRESS = parseAddress(EMAIL_FROM);
const BRANDING_DEFAULTS = {
  displayName: APP_NAME,
  accent: BRAND_COLOR,
  platformAddress: PLATFORM_ADDRESS,
};

// A firing stops starting work here, inside the edge runtime's 150 s request
// limit and the 120 s pg_net timeout the job's migration sets, so the caller
// records the response. What is left waits for the next firing of the cycle.
const EVENT_BUDGET_MS = 65_000;
// The emails that follow a push nobody got stop here.
const RECEIPT_BUDGET_MS = 72_000;
// Pushes and their receipts stop here, so a date that settles late in the
// budget still answers the caller in time.
const PUSH_DEADLINE_MS = 80_000;
// Expo writes most receipts within seconds of the push.
const RECEIPT_WAIT_MS = 15_000;
// The summary for hosts has the rest of the firing to itself, so a church with
// many reminders can't hold it up. It stops claiming hosts first, then pushing.
const SUMMARY_BUDGET_MS = 95_000;
const SUMMARY_PUSH_DEADLINE_MS = 110_000;
// Resend allows 10 requests a second per team.
const SEND_SPACING_MS = 110;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runDates(supabase: ServiceClient, orgs: Org[], startedAt: number) {
  const elapsed = () => Date.now() - startedAt;
  let lastSendAt = 0;
  const gate: QuotaGate = { reached: false };
  const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
    accessToken: EXPO_ACCESS_TOKEN,
    remainingMs: () => PUSH_DEADLINE_MS - elapsed(),
  });
  const run = await runEventReminders(supabase as unknown as EventRemindersClient, orgs, {
    now: new Date(startedAt),
    elapsed,
    budgetMs: EVENT_BUDGET_MS,
    receiptBudgetMs: RECEIPT_BUDGET_MS,
    pusher: {
      pushEach: pusher.pushEach,
      finish: async () => {
        const wait = Math.min(RECEIPT_WAIT_MS, EVENT_BUDGET_MS - elapsed());
        if (pusher.totals.sent > 0 && wait > 0) await sleep(wait);
        return await pusher.finish();
      },
    },
    sender: (org) => {
      // Total (never throws): a malformed branding row degrades to the env defaults.
      const branding = resolveEmailBranding(
        org.branding,
        BRANDING_DEFAULTS,
        org.id,
        org.org_email_domains[0] ?? null,
      );
      return async (notice: EventNotice) => {
        const email = renderNotice(notice, { siteUrl: SITE_URL, timeZone: org.timezone, branding });
        const wait = lastSendAt + SEND_SPACING_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastSendAt = Date.now();
        const key = {
          eventId: notice.date.recordEventId,
          occurrenceDate: notice.date.occurrenceDate,
          profileId: notice.profileId,
        };
        return await sendOrKeep(supabase as unknown as KeepClient, {
          orgId: org.id,
          profileId: notice.profileId,
          expiresAt: noticeExpiry(notice),
          event: {
            eventId: key.eventId,
            occurrenceDate: key.occurrenceDate,
            message: notice.message,
            about: notice.about.map((person) => person.id),
          },
          apiKey: RESEND_API_KEY,
          refId: notice.profileId,
          idempotencyKey: eventNoticeIdempotencyKey(notice.message, key),
          // Raw REST call, so the Reply-To field is snake_case `reply_to`.
          payload: {
            from: formatFromHeader(branding.orgName, branding.fromAddress),
            to: notice.email,
            subject: email.subject,
            html: email.html,
            ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
          },
        }, { now: new Date(), gate });
      };
    },
  });
  return { ...run, pushes: pusher.totals };
}

async function runSummaries(supabase: ServiceClient, orgs: Org[], startedAt: number) {
  const elapsed = () => Date.now() - startedAt;
  const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
    accessToken: EXPO_ACCESS_TOKEN,
    remainingMs: () => SUMMARY_PUSH_DEADLINE_MS - elapsed(),
  });
  const now = new Date(startedAt);
  const run = await runDailyAnswerNotices(supabase as unknown as AnswerNoticesClient, orgs, {
    now,
    before: cycleStart(now),
    pusher,
    remainingMs: () => SUMMARY_BUDGET_MS - elapsed(),
    siteUrl: SITE_URL,
    email: (org) => answerEmails(org, BRANDING_DEFAULTS),
  });
  const wait = Math.min(RECEIPT_WAIT_MS, SUMMARY_BUDGET_MS - elapsed());
  if (pusher.totals.sent > 0 && wait > 0) await sleep(wait);
  await run.settleLate(await pusher.finish());
  return { ...run.summary, pushes: pusher.totals };
}

// ── Entry point ───────────────────────────────────────────────────────────────

Deno.serve(serviceKeyCallerOnly(async (req) => {
  if (!runsDatesMode(await req.text())) {
    logError("request body names no mode this job runs, nothing sent", undefined, { route: "send-event-reminders" });
    return new Response(JSON.stringify({ error: "unrecognised body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const startedAt = Date.now();
    const supabase = createServiceClient();
    // Cast: structurally checking the full SupabaseClient against OrgListClient
    // trips TS2589 (excessively deep instantiation) on current supabase-js.
    // Re-verified at the pinned 2.110.9: a direct structural
    // assignment still trips TS2589, so the pin does not remove this cast.
    const orgs = await listActiveOrgs(supabase as unknown as OrgListClient);

    const run = await runDates(supabase, orgs, startedAt);
    const summaries = await runSummaries(supabase, orgs, startedAt);
    // One line at most, and none for a firing that did nothing.
    // A receipt error is only known after finish(), so it is not in failedItems.
    const pushesFailed = [run.pushes, summaries.pushes].some((p) => p.failed > 0 || p.unknown > 0);
    const summariesFailed = summaries.failed.length > 0 || summaries.failedItems.length > 0;
    if (summaries.notices > 0 || summariesFailed || run.due > 0 || run.failed.length > 0 || run.failedItems.length > 0 || pushesFailed) {
      logInfo("dates run", {
        route: "send-event-reminders",
        ids: {
          due: run.due,
          sent: run.emailsSent,
          rejected: run.emailsFailed,
          pushed: run.pushes.sent,
          pushesFailed: run.pushes.failed,
          pushesUnconfirmed: run.pushes.unknown,
          phonesForgotten: run.pushes.forgotten,
          orgsFailed: run.failed.length,
          eventsFailed: run.failedItems.length,
          summaries: summaries.notices,
          summaryEmailsQueued: summaries.emailsQueued,
          summariesPushed: summaries.pushes.sent,
          summaryOrgsFailed: summaries.failed.length,
          summariesFailed: summaries.failedItems.length,
          stoppedAtTimeBudget: Number(run.budgetExhausted),
          stoppedAtRateLimit: Number(run.rateLimited),
        },
      });
    }
    // Running out of time or being rate limited is not a failure: the next
    // firing of the cycle picks up what is left through the sent record.
    return new Response(JSON.stringify({ mode: "dates", ...run, summaries }), {
      status: run.failed.length > 0 || run.failedItems.length > 0 || summariesFailed || pushesFailed ? 500 : 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    // Total failure (e.g. listActiveOrgs threw) — no org ran. The body means
    // net._http_response carries a diagnosis instead of an empty 500; the
    // per-org-failure case above also returns 500 but with `failed[]` populated.
    logError("reminder run aborted before completion", err, { route: "send-event-reminders" });
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}));
