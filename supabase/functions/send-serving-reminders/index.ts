// Supabase Edge Function: send-serving-reminders
//
// Three modes. The pg_cron entries are defined in migrations (not here, so
// they survive a point-in-time restore or self-host from this repo):
//
//   - "send-serving-reminders-hourly" ({"mode":"hourly"}): remind the people
//     on the next service date, for each team whose reminder day and hour
//     have come in its church's time zone, recorded in
//     serving_reminder_passes / serving_reminder_sends so a rerun never
//     sends twice — see _shared/serving-hourly.ts
//   - "send-serving-monthly-broadcast" ({"mode":"monthly"}): broadcast open
//     service dates on the 1st
//
//     Both go by push, or by email when no push reached the person
//     (_shared/expo-push.ts, _shared/push-first.ts).
//   - daily (no body, or any other body): the mode the retired
//     "send-serving-reminders-daily" job used, with no sent record. Kept so
//     a function deployed ahead of the migration that retires that job
//     behaves as before; remove it, with private.serving_reminder_cutover(),
//     once a release has run on the hourly job.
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
  type EmailBranding,
} from "../_shared/branding.ts";
import { resolveGroupLinkMode, type GroupClient } from "../_shared/groups.ts";
import { greetingName, openDatesEmail, servingReminderEmail } from "../_shared/email-html.ts";
import {
  formatServiceDateWithYear,
  reminderRun,
  teamServiceDates,
} from "../_shared/serving-dates.ts";
import {
  runHourly,
  type HourlyClient,
  type Recipient,
  type SendOutcome,
} from "../_shared/serving-hourly.ts";
import { sendThroughResend, servingReminderIdempotencyKey } from "../_shared/resend.ts";
import {
  servingUnsubscribeFor,
  unsubscribeExpiry,
  type ServingUnsubscribe,
} from "../_shared/serving-unsubscribe.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { endOfLocalDay, type KeepClient, type QuotaGate, sendOrKeep } from "../_shared/email-queue.ts";
import {
  isOpenDatesRecipient,
  isServingReminderRecipient,
  takesOpenDatesEmail,
  takesOpenDatesPush,
} from "../_shared/serving-recipients.ts";
import { createExpoPusher, type ExpoPusher, type PushDevicesClient, type UndeliveredPush } from "../_shared/expo-push.ts";
import { type PushFirstPerson, sendPushFirst } from "../_shared/push-first.ts";
import { openDatesPushBody, servingPushNotice } from "../_shared/serving-push.ts";
import {
  forEachOrg,
  listActiveOrgs,
  OrgRunError,
  summarize,
  type ItemFailure,
  type Org,
  type OrgListClient,
  type OrgRunCounts,
} from "../_shared/orgs.ts";
import { logError, logInfo } from "../_shared/log.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();
// The app's one canonical host — the origin of every link in this mail. The
// non-prefixed twin of NEXT_PUBLIC_SITE_URL (Deno cannot read Next's env).
const SITE_URL = Deno.env.get("SITE_URL") || "https://two42.io";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") || "two42 <noreply@two42.io>";
const APP_NAME = Deno.env.get("APP_NAME") || "two42";
const BRAND_COLOR = Deno.env.get("BRAND_COLOR") || "#B85C38";
const SERVING_LINK_SECRET = Deno.env.get("SERVING_LINK_SECRET");
const SERVING_LINK_MODE = Deno.env.get("SERVING_LINK_MODE") || "signed";

// The hourly firing stops starting work here, inside the edge runtime's
// 150 s request limit and the 120 s pg_net timeout the job's migration sets,
// so the caller records the response. What is left waits for the next firing.
const HOURLY_BUDGET_MS = 90_000;
// The emails that follow a push nobody got stop here.
const RECEIPT_BUDGET_MS = 97_000;
// Pushes and their receipts stop here, so the caller is still answered in time.
const PUSH_DEADLINE_MS = 105_000;
// Expo writes most receipts within seconds of the push.
const RECEIPT_WAIT_MS = 15_000;
// Resend allows 10 requests a second per team.
const SEND_SPACING_MS = 110;
// The monthly email names this many open dates and links to the rest.
const MONTHLY_OPEN_DATES = 8;
// The monthly run's pushes and their receipts stop here, inside the edge
// runtime's 150 s request limit.
const MONTHLY_PUSH_DEADLINE_MS = 120_000;
// A signed link in a reminder works this long after its send date.
const LINK_TTL_DAYS = 60;

// The one place the service client is constructed. ReturnType of this
// CONCRETE zero-arg factory binds createClient's generics at the real call —
// unlike ReturnType<typeof createClient> (the unbound generic function),
// which resolves them to a different, incompatible instantiation; that is why
// this file once kept a hand-written SupabaseClient<any, "public", any> alias.
// Bound through the factory, the type tracks whatever the pinned 2.110.9
// call actually returns, so a version bump no longer needs the ALIAS
// re-derived — but the OrgListClient cast in Deno.serve still does (see its
// TS2589 note), and the pin still has to move in lockstep with
// package-lock.json. Mirrored byte-for-byte in send-event-reminders.
function createServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
}
type ServiceClient = ReturnType<typeof createServiceClient>;

// The platform From: address — the fallback for every org without a
// verified org_email_domains row whose domain passes the SENDING_DOMAIN gate
// in _shared/branding.ts. Mirrors lib/email/identity.ts.
const PLATFORM_ADDRESS = parseAddress(EMAIL_FROM);
const BRANDING_DEFAULTS = {
  displayName: APP_NAME,
  accent: BRAND_COLOR,
  platformAddress: PLATFORM_ADDRESS,
};

// ── HMAC token (same format as lib/serving/links.ts) ─────────────────────────

interface ServingLinkPayload {
  v: 1;
  a: "signup" | "cancel";
  g: string;
  d: string;
  p: string;
  exp: number;
}

function b64url(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function b64urlStr(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function hmacSign(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

async function createToken(
  payload: Omit<ServingLinkPayload, "v" | "exp">,
  secret: string,
  exp: number = Math.floor(Date.now() / 1000) + LINK_TTL_DAYS * 86400
): Promise<string> {
  const full: ServingLinkPayload = { v: 1, ...payload, exp };
  const payloadB64 = b64urlStr(JSON.stringify(full));
  return `${payloadB64}.${await hmacSign(payloadB64, secret)}`;
}

/**
 * The link and headers that stop serving emails, for a member without an
 * account only. It does not follow the group's link mode: that setting is
 * about acting on dates, and this person has no sign-in to fall back on.
 */
async function unsubscribeFor(
  p: { id: string; has_login?: boolean | null },
  orgId: string,
  fromMs: number = Date.now(),
): Promise<ServingUnsubscribe | null> {
  return await servingUnsubscribeFor(
    { profileId: p.id, orgId, hasLogin: p.has_login },
    { siteUrl: SITE_URL, secret: SERVING_LINK_SECRET, exp: unsubscribeExpiry(fromMs) },
  );
}

// ── Email ─────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lastSendAt = 0;

/** Keeps the send pace under Resend's limit across every loop in a firing. */
async function pace(): Promise<void> {
  const wait = lastSendAt + SEND_SPACING_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastSendAt = Date.now();
}

async function sendEmail(
  opts: {
    to: string;
    subject: string;
    html: string;
    refId: string;
    branding: EmailBranding;
    idempotencyKey?: string;
    /** Extra mail headers, such as List-Unsubscribe. */
    headers?: Record<string, string>;
    /** Keeps the email for after the quota resets once Resend's quota is reached. */
    keep?: { orgId: string; profileId: string; expiresAt: Date; gate: QuotaGate };
  },
  supabase?: ServiceClient,
): Promise<SendOutcome> {
  await pace();
  const send = {
    apiKey: RESEND_API_KEY,
    refId: opts.refId,
    idempotencyKey: opts.idempotencyKey,
    // Raw REST call, so the Reply-To field is snake_case `reply_to` — not
    // the camelCase `replyTo` the SDK uses in lib/email/resend.ts.
    payload: {
      from: formatFromHeader(opts.branding.orgName, opts.branding.fromAddress),
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      ...(opts.branding.replyTo ? { reply_to: opts.branding.replyTo } : {}),
      ...(opts.headers ? { headers: opts.headers } : {}),
    },
  };
  if (!opts.keep || !supabase) return await sendThroughResend(send);
  const { gate, ...target } = opts.keep;
  return await sendOrKeep(supabase as unknown as KeepClient, { ...send, ...target }, { now: new Date(), gate });
}

// ── Shared: resolve link mode ─────────────────────────────────────────────────

// The link mode is a per-group setting, and several teams share a group, so
// it is memoised per org run. resolveGroupLinkMode throws on a query error —
// inside the team loop that is a per-team failure, not a silent downgrade to
// unsigned links. Same TS2589 reason as the OrgListClient cast in Deno.serve.
async function canSignForGroup(
  supabase: ServiceClient,
  orgId: string,
  groupId: string,
  cache: Map<string, boolean>,
): Promise<boolean> {
  const cached = cache.get(groupId);
  if (cached !== undefined) return cached;
  const mode = await resolveGroupLinkMode(
    supabase as unknown as GroupClient,
    orgId,
    groupId,
    SERVING_LINK_MODE,
  );
  const canSign = mode === "signed" && !!SERVING_LINK_SECRET;
  cache.set(groupId, canSign);
  return canSign;
}

// ── Daily mode: remind attendees of the next covered service date ────────────

async function runDaily(
  supabase: ServiceClient,
  org: Org,
  linkModes: Map<string, boolean>,
  branding: EmailBranding,
  baseUrl: string
): Promise<OrgRunCounts> {
  const orgId = org.id;
  // Before any send: a zone Intl rejects fails this org, not its emails.
  const { weekday, serviceDate } = reminderRun(org);

  let sent = 0;
  let sendFailures = 0;
  const itemFailures: ItemFailure[] = [];

  // Only process teams whose reminder_days include today
  const { data: teamSettings, error: teamSettingsError } = await supabase
    .from("serving_team_settings")
    .select("team_id, reminder_days")
    .eq("org_id", orgId)
    .eq("enabled", true)
    .contains("reminder_days", [weekday]);

  if (teamSettingsError) {
    // Genuinely org-level: no team loop has begun, so there is nothing to
    // isolate per-team yet (itemFailures is necessarily empty here).
    logError("serving_team_settings query failed", teamSettingsError, { route: "send-serving-reminders", ids: { org: orgId } });
    throw new OrgRunError(`serving_team_settings query failed: ${teamSettingsError.message}`, { sent, sendFailures, itemFailures });
  }
  if (!teamSettings?.length) return { sent, sendFailures, itemFailures };

  // Per-team fault isolation: each team's body runs inside a try so
  // one team's failure is recorded in itemFailures and the org's remaining
  // teams still run. Query failures inside the loop throw plain Errors (not
  // OrgRunError) so the catch records them per-team instead of aborting the
  // org; `sent` / `sendFailures` are function-scoped, so partial counts
  // survive a caught team.
  for (const { team_id } of teamSettings) {
    try {
      const { data: group, error: groupError } = await supabase
        .from("teams")
        .select("name, group_id")
        .eq("org_id", orgId)
        .eq("id", team_id)
        .maybeSingle();
      if (groupError) {
        // Recorded via the catch below — this used to be a silent skip whose
        // only record was a log line, invisible to the run summary.
        logError("teams query failed", groupError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`teams query failed: ${groupError.message}`);
      }
      if (!group) continue; // a genuinely absent team is not an error
      const teamName = group.name as string;
      const group_id = group.group_id as string;
      const canSign = await canSignForGroup(supabase, orgId, group_id, linkModes);

      // The embed carries no org_id filter and needs none: the parent row is
      // org-filtered below and composite (col, org_id) FKs keep the traversal
      // inside this tenant. See the note in _shared/orgs.ts.
      const { data: signup, error: signupError } = await supabase
        .from("serving_signups")
        .select("id, serving_signup_attendees(profiles(id, first_name, preferred_name, email, email_announcements, role, has_login))")
        .eq("org_id", orgId)
        .eq("team_id", team_id)
        .eq("service_date", serviceDate)
        .maybeSingle();
      if (signupError) {
        logError("serving_signups query failed", signupError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`serving_signups query failed: ${signupError.message}`);
      }

      if (!signup) continue; // open date — no reminder to send

      const attendees = (signup.serving_signup_attendees ?? []) as unknown as Array<{
        profiles: {
          id: string;
          first_name: string | null;
          preferred_name: string | null;
          email: string | null;
          email_announcements: boolean;
          role: string;
          has_login: boolean | null;
        } | null;
      }>;

      const recipients = attendees
        .map((a) => a.profiles)
        .filter(isServingReminderRecipient);
      if (recipients.length === 0) continue;

      for (const p of recipients) {
        let cancelUrl = `${baseUrl}/g/${group_id}/serving/${team_id}`;
        if (canSign) {
          cancelUrl = `${baseUrl}/serving/go?token=${await createToken(
            { a: "cancel", g: team_id, d: serviceDate, p: p.id },
            SERVING_LINK_SECRET!
          )}`;
        }

        const unsubscribe = await unsubscribeFor(p, orgId);
        const outcome = await sendEmail({
          to: p.email,
          refId: p.id,
          branding,
          headers: unsubscribe?.headers,
          ...servingReminderEmail({
            orgName: branding.orgName,
            accent: branding.accent,
            name: greetingName(p.preferred_name, p.first_name),
            teamName,
            dateLabel: formatServiceDateWithYear(serviceDate),
            cancelUrl,
            unsubscribeUrl: unsubscribe?.url,
          }),
        });
        if (outcome === "sent") sent++;
        else sendFailures++;
      }
    } catch (err) {
      // Keyed by team_id, never the team name — names are org-defined free
      // text (tenant content) and fragile as diagnostic keys.
      logError("team failed, continuing with remaining teams", err, {
        route: "send-serving-reminders",
        ids: { org: orgId, team: team_id },
      });
      itemFailures.push({
        item: team_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { sent, sendFailures, itemFailures };
}

// ── Monthly mode: broadcast open service dates to the whole team ─────────────

async function runMonthly(
  supabase: ServiceClient,
  org: Org,
  linkModes: Map<string, boolean>,
  branding: EmailBranding,
  baseUrl: string,
  gate: QuotaGate,
  pusher: Pick<ExpoPusher, "pushEach">,
  settles: Array<(undelivered: readonly UndeliveredPush[]) => Promise<void>>,
): Promise<OrgRunCounts> {
  const orgId = org.id;
  // Before any send: a zone Intl rejects fails this org, not its emails.
  const { today } = reminderRun(org);

  let sent = 0;
  let sendFailures = 0;
  const itemFailures: ItemFailure[] = [];

  const { data: teamSettings, error: teamSettingsError } = await supabase
    .from("serving_team_settings")
    .select("team_id, window_weeks, schedule, date_from, date_to")
    .eq("org_id", orgId)
    .eq("enabled", true);

  if (teamSettingsError) {
    // Genuinely org-level: no team loop has begun, so there is nothing to
    // isolate per-team yet (itemFailures is necessarily empty here).
    logError("serving_team_settings query failed", teamSettingsError, { route: "send-serving-reminders", ids: { org: orgId } });
    throw new OrgRunError(`serving_team_settings query failed: ${teamSettingsError.message}`, { sent, sendFailures, itemFailures });
  }
  if (!teamSettings?.length) return { sent, sendFailures, itemFailures };

  // Per-team fault isolation: each team's body runs inside a try so
  // one team's failure is recorded in itemFailures and the org's remaining
  // teams still run. Query failures inside the loop throw plain Errors (not
  // OrgRunError) so the catch records them per-team instead of aborting the
  // org; `sent` / `sendFailures` are function-scoped, so partial counts
  // survive a caught team.
  for (const settings of teamSettings) {
    const team_id = settings.team_id as string;
    try {
      let teamSent = 0;
      const { data: group, error: groupError } = await supabase
        .from("teams")
        .select("name, group_id")
        .eq("org_id", orgId)
        .eq("id", team_id)
        .maybeSingle();
      if (groupError) {
        // Recorded via the catch below — this used to be a silent skip whose
        // only record was a log line, invisible to the run summary.
        logError("teams query failed", groupError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`teams query failed: ${groupError.message}`);
      }
      if (!group) continue; // a genuinely absent team is not an error
      const teamName = group.name as string;
      const group_id = group.group_id as string;
      const canSign = await canSignForGroup(supabase, orgId, group_id, linkModes);

      const serviceDates = teamServiceDates(
        {
          schedule: settings.schedule === "set" ? "set" : "rolling",
          window_weeks: settings.window_weeks,
          date_from: settings.date_from ?? null,
          date_to: settings.date_to ?? null,
        },
        today,
      );
      if (serviceDates.length === 0) continue; // a block that has ended

      // Find which dates are already covered
      const { data: signups, error: signupsError } = await supabase
        .from("serving_signups")
        .select("service_date")
        .eq("org_id", orgId)
        .eq("team_id", team_id)
        .in("service_date", serviceDates);
      if (signupsError) {
        logError("serving_signups query failed", signupsError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`serving_signups query failed: ${signupsError.message}`);
      }

      const covered = new Set((signups ?? []).map((s) => s.service_date as string));
      const openDates = serviceDates.filter((d) => !covered.has(d));

      if (!openDates.length) continue; // all covered — nothing to broadcast
      // The email names the first few and links to the schedule for the rest.
      const listedDates = openDates.slice(0, MONTHLY_OPEN_DATES);

      // Get all team members. The profiles embed is org-safe by FK traversal
      // from the org-filtered team_members parent — see _shared/orgs.ts.
      const { data: members, error: membersError } = await supabase
        .from("team_members")
        .select("profiles(id, first_name, preferred_name, email, email_announcements, role, has_login)")
        .eq("org_id", orgId)
        .eq("team_id", team_id);
      if (membersError) {
        logError("team_members query failed", membersError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`team_members query failed: ${membersError.message}`);
      }

      const recipients = (members ?? [])
        .map(
          (row) =>
            row.profiles as unknown as {
              id: string;
              first_name: string | null;
              preferred_name: string | null;
              email: string | null;
              email_announcements: boolean;
              role: string;
              has_login: boolean | null;
            } | null,
        )
        .filter(isOpenDatesRecipient);

      // Read here, not embedded: the choices hang off the profile, not the team.
      const { data: choices, error: choicesError } = recipients.length
        ? await supabase
          .from("notification_choices")
          .select("profile_id, push_serving")
          .eq("org_id", orgId)
          .in("profile_id", recipients.map((m) => m.id))
        : { data: [], error: null };
      if (choicesError) {
        logError("notification_choices query failed", choicesError, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        throw new Error(`notification_choices query failed: ${choicesError.message}`);
      }
      const pushServing = new Map((choices ?? []).map((c) => [c.profile_id as string, c.push_serving as boolean]));

      // A date that has passed needs no one, so a kept email lapses after the last one listed.
      const expiresAt = endOfLocalDay([...listedDates].sort()[listedDates.length - 1], org.timezone);
      const scheduleUrl = `${baseUrl}/g/${group_id}/serving/${team_id}`;
      // The push counts every open date, also the ones the email leaves out of its list.
      const pushBody = openDatesPushBody(openDates);

      const people = recipients.map((m): PushFirstPerson => ({
        profileId: m.id,
        push: takesOpenDatesPush(m, pushServing.get(m.id))
          ? servingPushNotice({ profileId: m.id, groupId: group_id, teamId: team_id, teamName }, pushBody)
          : null,
        email: takesOpenDatesEmail(m)
          ? async () => {
            const dates = await Promise.all(
              listedDates.map(async (date) => ({
                dateLabel: formatServiceDateWithYear(date),
                url: canSign
                  ? `${baseUrl}/serving/go?token=${await createToken(
                    { a: "signup", g: team_id, d: date, p: m.id },
                    SERVING_LINK_SECRET!
                  )}`
                  : scheduleUrl,
              }))
            );

            const unsubscribe = await unsubscribeFor(m, orgId);
            const outcome = await sendEmail({
              to: m.email,
              refId: m.id,
              keep: { orgId, profileId: m.id, expiresAt, gate },
              branding,
              headers: unsubscribe?.headers,
              ...openDatesEmail({
                orgName: branding.orgName,
                accent: branding.accent,
                name: greetingName(m.preferred_name, m.first_name),
                teamName,
                dates,
                scheduleUrl,
                unsubscribeUrl: unsubscribe?.url,
              }),
            }, supabase);
            if (outcome === "sent") sent++;
            else sendFailures++;
            return outcome === "sent" ? "sent" : "failed";
          }
          : null,
      }));

      const { result, settle } = await sendPushFirst(orgId, people, {
        pusher,
        onPushError: (err) => {
          logError("open dates pushes were not sent", err, { route: "send-serving-reminders", ids: { org: orgId, team: team_id } });
        },
      });
      settles.push(settle);
      teamSent = result.told;

      // Log broadcast (service key bypasses RLS; sent_by = null marks automated;
      // org_id comes from the row context being processed, not a constant).
      // It carries no note, so the note on the team's page stays as it is.
      // Recorded, not thrown, on failure — the notices have already gone out,
      // so this must not read as a failed team send. It is pushed onto this
      // org's itemFailures[], which summarize() flattens into the run
      // summary's failedItems[] (the old "log line is the only record" caveat
      // no longer applies).
      const { error: broadcastError } = await supabase.from("serving_broadcasts").insert({
        team_id,
        sent_by: null,
        org_id: orgId,
        subject: `${teamName}: dates that still need someone`,
        open_dates: openDates,
        recipient_count: teamSent,
      });
      if (broadcastError) {
        logError("serving_broadcasts insert failed for team", broadcastError, {
          route: "send-serving-reminders",
          ids: { org: orgId, team: team_id },
        });
        itemFailures.push({
          item: team_id,
          error: `serving_broadcasts insert failed: ${broadcastError.message}`,
        });
      }
    } catch (err) {
      // Keyed by team_id, never the team name — names are org-defined free
      // text (tenant content) and fragile as diagnostic keys.
      logError("team failed, continuing with remaining teams", err, {
        route: "send-serving-reminders",
        ids: { org: orgId, team: team_id },
      });
      itemFailures.push({
        item: team_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { sent, sendFailures, itemFailures };
}

// ── Hourly mode: one reminder per person per team per local day ──────────────

async function runHourlyMode(supabase: ServiceClient, orgs: Org[]) {
  const startedAt = Date.now();
  const gate: QuotaGate = { reached: false };
  const elapsed = () => Date.now() - startedAt;
  const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
    accessToken: EXPO_ACCESS_TOKEN,
    remainingMs: () => PUSH_DEADLINE_MS - elapsed(),
  });
  const run = await runHourly(supabase as unknown as HourlyClient, orgs, {
    now: new Date(startedAt),
    elapsed,
    budgetMs: HOURLY_BUDGET_MS,
    receiptBudgetMs: RECEIPT_BUDGET_MS,
    pusher: {
      pushEach: pusher.pushEach,
      finish: async () => {
        const wait = Math.min(RECEIPT_WAIT_MS, HOURLY_BUDGET_MS - elapsed());
        if (pusher.totals.sent > 0 && wait > 0) await sleep(wait);
        return await pusher.finish();
      },
    },
    sender: (org) => {
      const linkModes = new Map<string, boolean>();
      const branding = resolveEmailBranding(
        org.branding,
        BRANDING_DEFAULTS,
        org.id,
        org.org_email_domains[0] ?? null,
      );
      return async (r: Recipient) => {
        let cancelUrl = `${SITE_URL}/g/${r.groupId}/serving/${r.teamId}`;
        if (await canSignForGroup(supabase, org.id, r.groupId, linkModes)) {
          // The link expires a fixed time after the send date, not after
          // the attempt, so a retry builds the same body and Resend treats
          // it as the same request.
          const exp = Math.floor(Date.parse(`${r.sendDate}T00:00:00Z`) / 1000) + LINK_TTL_DAYS * 86400;
          cancelUrl = `${SITE_URL}/serving/go?token=${await createToken(
            { a: "cancel", g: r.teamId, d: r.serviceDate, p: r.profileId },
            SERVING_LINK_SECRET!,
            exp,
          )}`;
        }
        // Dated from the send date for the same reason as the cancel link.
        const unsubscribe = await unsubscribeFor(
          { id: r.profileId, has_login: r.hasLogin },
          org.id,
          Date.parse(`${r.sendDate}T00:00:00Z`),
        );
        return await sendEmail({
          to: r.email,
          refId: r.profileId,
          branding,
          headers: unsubscribe?.headers,
          idempotencyKey: servingReminderIdempotencyKey(r),
          // A reminder that arrives after its date is no use.
          keep: { orgId: org.id, profileId: r.profileId, expiresAt: endOfLocalDay(r.serviceDate, org.timezone), gate },
          ...servingReminderEmail({
            orgName: branding.orgName,
            accent: branding.accent,
            name: greetingName(r.preferredName, r.firstName),
            teamName: r.teamName,
            dateLabel: formatServiceDateWithYear(r.serviceDate),
            cancelUrl,
            unsubscribeUrl: unsubscribe?.url,
          }),
        }, supabase);
      };
    },
  });
  return { ...run, pushes: pusher.totals };
}

// ── Entry point ───────────────────────────────────────────────────────────────

Deno.serve(serviceKeyCallerOnly(async (req) => {
  let mode = "daily";
  // A present but unparseable body is an alarm — it means the hourly job's
  // {"mode":"hourly"} or the monthly job's {"mode":"monthly"} did not
  // arrive, and the run silently falls back to the retired daily mode, which
  // keeps no sent record. The two conditions are distinguished rather than
  // both swallowed.
  const rawBody = await req.text().catch(() => "");
  if (rawBody.trim()) {
    try {
      const body = JSON.parse(rawBody);
      if (body?.mode === "monthly") mode = "monthly";
      if (body?.mode === "hourly") mode = "hourly";
    } catch (err) {
      logError("request body present but unparseable, defaulting to daily", err, { route: "send-serving-reminders" });
    }
  }

  try {
    const supabase = createServiceClient();
    // Cast: structurally checking the full SupabaseClient against OrgListClient
    // trips TS2589 (excessively deep instantiation) on current supabase-js.
    // Re-verified at the pinned 2.110.9: a direct structural
    // assignment still trips TS2589, so the pin does not remove this cast.
    const orgs = await listActiveOrgs(supabase as unknown as OrgListClient);

    if (mode === "hourly") {
      const hourly = await runHourlyMode(supabase, orgs);
      // One line at most, and none for a firing that did nothing.
      // A receipt error is only known after finish(), so it is not in failedItems.
      const pushesFailed = hourly.pushes.failed > 0 || hourly.pushes.unknown > 0;
      if (hourly.due > 0 || hourly.failed.length > 0 || hourly.failedItems.length > 0 || pushesFailed) {
        logInfo("hourly run", {
          route: "send-serving-reminders",
          ids: {
            due: hourly.due,
            sent: hourly.emailsSent,
            rejected: hourly.emailsFailed,
            pushed: hourly.pushes.sent,
            pushesFailed: hourly.pushes.failed,
            pushesUnconfirmed: hourly.pushes.unknown,
            phonesForgotten: hourly.pushes.forgotten,
            orgsFailed: hourly.failed.length,
            teamsFailed: hourly.failedItems.length,
            stoppedAtTimeBudget: Number(hourly.budgetExhausted),
            stoppedAtRateLimit: Number(hourly.rateLimited),
          },
        });
      }
      // Running out of time or being rate limited is not a failure: the next
      // firing picks up what is left through the sent record.
      return new Response(JSON.stringify({ mode, ...hourly }), {
        status: hourly.failed.length > 0 || hourly.failedItems.length > 0 || pushesFailed ? 500 : 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const gate: QuotaGate = { reached: false };
    const startedAt = Date.now();
    const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
      accessToken: EXPO_ACCESS_TOKEN,
      remainingMs: () => MONTHLY_PUSH_DEADLINE_MS - (Date.now() - startedAt),
    });
    const settles: Array<(undelivered: readonly UndeliveredPush[]) => Promise<void>> = [];
    const summary = summarize(
      await forEachOrg(orgs, async (org) => {
        // Per-group link modes, resolved lazily inside the team loop and
        // memoised for this org's run only.
        const linkModes = new Map<string, boolean>();
        // resolveEmailBranding is total (never throws): a malformed branding
        // row degrades to the env defaults, not an org-level failure.
        const branding = resolveEmailBranding(
          org.branding,
          BRANDING_DEFAULTS,
          org.id,
          org.org_email_domains[0] ?? null,
        );
        return mode === "monthly"
          ? await runMonthly(supabase, org, linkModes, branding, SITE_URL, gate, pusher, settles)
          : await runDaily(supabase, org, linkModes, branding, SITE_URL);
      }),
    );

    // Expo's receipts can say that a push it took reached no phone after all.
    // Those people get the email they would have had.
    if (mode === "monthly") {
      if (pusher.totals.sent > 0) await sleep(RECEIPT_WAIT_MS);
      const undelivered = await pusher.finish();
      for (const settle of settles) await settle(undelivered);
    }

    if (summary.failed.length > 0 || summary.failedItems.length > 0 || summary.emailsFailed > 0) {
      logError("run completed with failures", undefined, {
        route: "send-serving-reminders",
        step: mode,
        ids: {
          orgsFailed: summary.failed.length,
          orgs: summary.orgs,
          teamsFailed: summary.failedItems.length,
          rejected: summary.emailsFailed,
        },
      });
    }

    // Status contract: see summarize() in _shared/orgs.ts — 500 when any org
    // OR any team failed (pg_net records it in net._http_response; nothing
    // retries a 5xx, so no duplicate sends), 200 only for a clean run.
    return new Response(
      JSON.stringify({ mode, message: `Sent ${summary.emailsSent} emails`, ...summary, pushes: pusher.totals }),
      {
        status: summary.failed.length > 0 || summary.failedItems.length > 0 ? 500 : 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    // Total failure (e.g. listActiveOrgs threw) — no org ran. The body means
    // net._http_response carries a diagnosis instead of an empty 500; the
    // per-org-failure case above also returns 500 but with `failed[]` populated.
    logError("reminder run aborted before completion", err, { route: "send-serving-reminders", step: mode });
    return new Response(
      JSON.stringify({ mode, error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}));
