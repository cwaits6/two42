// Supabase Edge Function: send-supper-reminders
//
// The day before each Supper club supper, reminds the people at its table
// who have not said Not going. A push gives the time and the host; the email,
// for whoever no push reached, adds the address and who is coming
// (_shared/expo-push.ts). Scheduled as "send-supper-reminders-daily" at 15:00, 16:00 and
// 17:00 UTC by supabase/migrations/20261205000000_supper_club.sql; the
// first firing sends and the other two finish what a failed or cut-off
// firing left, through the sent record in supper_reminder_passes /
// supper_reminder_sends — see _shared/supper-reminders.ts.
//
// Runs with the service key (BYPASSRLS), so tenant isolation lives in the
// query text: iterates every active organization and filters each query on
// org_id explicitly.

// Pinned exactly, as in send-event-reminders: bump both together.
import { createClient } from "npm:@supabase/supabase-js@2.110.9";
import { serviceKeyCallerOnly } from "../_shared/caller-auth.ts";
import { formatFromHeader, parseAddress, resolveEmailBranding } from "../_shared/branding.ts";
import {
  type SupperReminder,
  type SupperRemindersClient,
  runSupperReminders,
} from "../_shared/supper-reminders.ts";
import { formatReminderDate } from "../_shared/event-time.ts";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import { supperReminderEmail, greetingName } from "../_shared/email-html.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { supperReminderIdempotencyKey } from "../_shared/resend.ts";
import { type KeepClient, type QuotaGate, sendOrKeep } from "../_shared/email-queue.ts";
import { listActiveOrgs, type OrgListClient } from "../_shared/orgs.ts";
import { logError, logInfo } from "../_shared/log.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();
// The app's one canonical host: the origin of every link in this mail.
const SITE_URL = Deno.env.get("SITE_URL") || "https://two42.io";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") || "two42 <noreply@two42.io>";
const APP_NAME = Deno.env.get("APP_NAME") || "two42";
const BRAND_COLOR = Deno.env.get("BRAND_COLOR") || "#B85C38";

const BRANDING_DEFAULTS = {
  displayName: APP_NAME,
  accent: BRAND_COLOR,
  platformAddress: parseAddress(EMAIL_FROM),
};

// Inside the edge runtime's 150 s request limit and the job's 120 s pg_net
// timeout; what is left waits for the next firing of the cycle.
const BUDGET_MS = 90_000;
// The emails that follow a push nobody got stop here.
const RECEIPT_BUDGET_MS = 97_000;
// Pushes and their receipts stop here, so the caller is still answered in time.
const PUSH_DEADLINE_MS = 105_000;
// Expo writes most receipts within seconds of the push.
const RECEIPT_WAIT_MS = 15_000;
// Resend allows 10 requests a second per team.
const SEND_SPACING_MS = 110;

Deno.serve(serviceKeyCallerOnly(async () => {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
    // Cast: a structural check of the full client trips TS2589 (excessively
    // deep instantiation), as in send-event-reminders.
    const orgs = await listActiveOrgs(supabase as unknown as OrgListClient);
    const startedAt = Date.now();
    let lastSendAt = 0;
    const gate: QuotaGate = { reached: false };
    const elapsed = () => Date.now() - startedAt;
    const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
      accessToken: EXPO_ACCESS_TOKEN,
      remainingMs: () => PUSH_DEADLINE_MS - elapsed(),
    });

    const run = await runSupperReminders(supabase as unknown as SupperRemindersClient, orgs, {
      now: new Date(startedAt),
      elapsed,
      budgetMs: BUDGET_MS,
      receiptBudgetMs: RECEIPT_BUDGET_MS,
      pusher: {
        pushEach: pusher.pushEach,
        finish: async () => {
          const wait = Math.min(RECEIPT_WAIT_MS, BUDGET_MS - elapsed());
          if (pusher.totals.sent > 0 && wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
          return await pusher.finish();
        },
      },
      sender: (org) => {
        const branding = resolveEmailBranding(org.branding, BRANDING_DEFAULTS, org.id, org.org_email_domains[0] ?? null);
        return async (r: SupperReminder) => {
          const email = supperReminderEmail({
            orgName: branding.orgName,
            accent: branding.accent,
            name: greetingName(r.preferredName, r.firstName),
            rotationTitle: r.details.rotationTitle,
            dateLabel: formatReminderDate(r.supper.startIso, org.timezone),
            hostNames: r.details.hostNames,
            address: r.details.address,
            coming: r.details.coming,
            bringing: r.bringing,
            pageUrl: `${SITE_URL}/g/${r.supper.groupId}/supper-club`,
          });
          const wait = lastSendAt + SEND_SPACING_MS - Date.now();
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
          lastSendAt = Date.now();
          return await sendOrKeep(supabase as unknown as KeepClient, {
            orgId: org.id,
            profileId: r.profileId,
            // A reminder that arrives after the supper is no use.
            expiresAt: new Date(r.supper.startIso),
            apiKey: RESEND_API_KEY,
            refId: r.profileId,
            idempotencyKey: supperReminderIdempotencyKey({
              supperId: r.supper.supperId,
              supperDate: r.supper.supperDate,
              profileId: r.profileId,
            }),
            // Raw REST call, so the Reply-To field is snake_case `reply_to`.
            payload: {
              from: formatFromHeader(branding.orgName, branding.fromAddress),
              to: r.email,
              subject: email.subject,
              html: email.html,
              ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
            },
          }, { now: new Date(), gate });
        };
      },
    });

    // A receipt error is only known after finish(), so it is not in failedItems.
    const pushes = pusher.totals;
    const pushesFailed = pushes.failed > 0 || pushes.unknown > 0;
    if (run.due > 0 || run.failed.length > 0 || run.failedItems.length > 0 || pushesFailed) {
      logInfo("supper reminder run", {
        route: "send-supper-reminders",
        ids: {
          due: run.due,
          sent: run.emailsSent,
          rejected: run.emailsFailed,
          pushed: pushes.sent,
          pushesFailed: pushes.failed,
          pushesUnconfirmed: pushes.unknown,
          phonesForgotten: pushes.forgotten,
          orgsFailed: run.failed.length,
          suppersFailed: run.failedItems.length,
          stoppedAtTimeBudget: Number(run.budgetExhausted),
          stoppedAtRateLimit: Number(run.rateLimited),
        },
      });
    }
    return new Response(JSON.stringify({ ...run, pushes }), {
      status: run.failed.length > 0 || run.failedItems.length > 0 || pushesFailed ? 500 : 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    logError("supper reminder run aborted before completion", err, { route: "send-supper-reminders" });
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}));
