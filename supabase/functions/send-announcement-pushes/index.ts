// Supabase Edge Function: send-announcement-pushes
//
// Tells each person who moved in from an event's waiting list, or the household
// of one without an account, by push and a queued email. Tells each host who
// chose Each answer about the answers to their event, by push or else by a
// queued email. Sends each new event's invitation, once, to the members of its
// group: a push, or else an email. Tells each person a host put down for an item
// on an event's list, once: a push, or else an email. Tells the people who can
// answer a request to join a team, and then the person who asked, once: a push,
// and for an approval alone an email when no push reached them. Tells a person
// that someone named them as a parent or a child, once: a push, or else an
// email; and then the person who asked that it was accepted, by push alone.
// Pushes each announcement, once, to the phones of its group's members who
// have Announcements on, and queues its email to those with Email
// for Announcements on. Pushes each new comment on an announcement, once, to the
// person who wrote the announcement. Tells each person whose account got a
// passkey, by email. Then sends what is due in queued_emails:
// those emails, and any email Resend refused earlier for its quota. Scheduled as
// "send-announcement-pushes" every 5 minutes by
// supabase/migrations/20261218000000_push_devices.sql; the claim in
// announcement_push_sends keeps a rerun from pushing anything twice — see
// _shared/announcement-pushes.ts, _shared/announcement-comment-pushes.ts,
// _shared/event-spot-notices.ts, _shared/event-answer-notices.ts,
// _shared/event-invitations.ts, _shared/event-item-notices.ts,
// _shared/team-request-notices.ts, _shared/family-notices.ts,
// _shared/passkey-notices.ts and _shared/email-queue.ts.
//
// Runs with the service key (BYPASSRLS), so tenant isolation lives in the
// query text: iterates every active organization and filters each query on
// org_id explicitly. The passkey emails alone are per sign-in account.

// Pinned exactly, as in send-event-reminders: bump both together.
import { createClient } from "npm:@supabase/supabase-js@2.110.9";
import { serviceKeyCallerOnly } from "../_shared/caller-auth.ts";
import {
  type AnnouncementEmailBuilder,
  type AnnouncementPushesClient,
  runAnnouncementPushes,
} from "../_shared/announcement-pushes.ts";
import {
  type AnnouncementCommentPushesClient,
  runAnnouncementCommentPushes,
} from "../_shared/announcement-comment-pushes.ts";
import { announcementParagraphs } from "../_shared/announcement-text.ts";
import { formatFromHeader, parseAddress, resolveEmailBranding } from "../_shared/branding.ts";
import { answerEmails } from "../_shared/event-answer-email.ts";
import { type AnswerNoticesClient, runEachAnswerNotices } from "../_shared/event-answer-notices.ts";
import { invitationEmails } from "../_shared/event-invitation-email.ts";
import { type EventInvitationsClient, runEventInvitations } from "../_shared/event-invitations.ts";
import { type ItemNoticesClient, itemNoticeEmails, runEventItemNotices } from "../_shared/event-item-notices.ts";
import {
  runTeamRequestNotices,
  teamRequestEmails,
  type TeamRequestNoticesClient,
} from "../_shared/team-request-notices.ts";
import { familyRequestEmails, type FamilyNoticesClient, runFamilyNotices } from "../_shared/family-notices.ts";
import { announcementEmail, greetingName, passkeyAddedEmail, spotNoticeEmail } from "../_shared/email-html.ts";
import { type QueuedEmailsClient, runQueuedEmails } from "../_shared/email-queue.ts";
import {
  runEventSpotNotices,
  spotEmailContent,
  type SpotNoticeEmailBuilder,
  type SpotNoticesClient,
} from "../_shared/event-spot-notices.ts";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import { type PasskeyNoticesClient, runPasskeyNotices } from "../_shared/passkey-notices.ts";
import { sendThroughResend } from "../_shared/resend.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { listActiveOrgs, type Org, type OrgListClient } from "../_shared/orgs.ts";
import { logError, logInfo } from "../_shared/log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
// The app's one canonical host — the origin of every link in this mail.
const SITE_URL = Deno.env.get("SITE_URL") || "https://two42.io";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") || "two42 <noreply@two42.io>";
const APP_NAME = Deno.env.get("APP_NAME") || "two42";
const BRAND_COLOR = Deno.env.get("BRAND_COLOR") || "#B85C38";
const BRANDING_DEFAULTS = {
  displayName: APP_NAME,
  accent: BRAND_COLOR,
  platformAddress: parseAddress(EMAIL_FROM),
};
// Inside the 120 s pg_net timeout the job's migration sets, so the caller
// records the response. An announcement not yet attempted by then, and an
// email not yet sent, is left for a later firing.
const DEADLINE_MS = 110_000;
// Resend allows 10 requests a second per team.
const SEND_SPACING_MS = 110;

/** Per church, the Resend request body for one member's announcement email. */
function announcementEmails(org: Org): AnnouncementEmailBuilder {
  const branding = resolveEmailBranding(org.branding, BRANDING_DEFAULTS, org.id, org.org_email_domains[0] ?? null);
  return (announcement, recipient) => {
    const email = announcementEmail({
      orgName: branding.orgName,
      accent: branding.accent,
      name: greetingName(recipient.preferredName, recipient.firstName),
      groupName: announcement.groups?.name ?? null,
      title: announcement.title,
      paragraphs: announcementParagraphs(announcement.content),
      announcementsUrl: `${SITE_URL}/g/${announcement.group_id}/announcements`,
      settingsUrl: `${SITE_URL}/settings`,
    });
    // Raw REST body, so the Reply-To field is snake_case `reply_to`.
    return {
      from: formatFromHeader(branding.orgName, branding.fromAddress),
      to: recipient.email,
      subject: email.subject,
      html: email.html,
      ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
    };
  };
}

/** Per church, the Resend request body for one moved-in notice's email. */
function spotNoticeEmails(org: Org): SpotNoticeEmailBuilder {
  const branding = resolveEmailBranding(org.branding, BRANDING_DEFAULTS, org.id, org.org_email_domains[0] ?? null);
  return (notice) => {
    const email = spotNoticeEmail({
      orgName: branding.orgName,
      accent: branding.accent,
      ...spotEmailContent(notice, org.timezone, SITE_URL),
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

Deno.serve(serviceKeyCallerOnly(async () => {
  try {
    const startedAt = Date.now();
    const remainingMs = () => DEADLINE_MS - (Date.now() - startedAt);
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
    // Cast: a structural check of the full client trips TS2589 (excessively
    // deep instantiation), as in send-event-reminders.
    const orgs = await listActiveOrgs(supabase as unknown as OrgListClient);
    const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
      accessToken: EXPO_ACCESS_TOKEN,
      remainingMs,
    });
    let lastSendAt = 0;
    const spaced = async (send: Parameters<typeof sendThroughResend>[0]) => {
      const wait = lastSendAt + SEND_SPACING_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastSendAt = Date.now();
      return await sendThroughResend(send);
    };
    // First: someone may have to act on it, and it needs no church.
    const passkeys = await runPasskeyNotices(supabase as unknown as PasskeyNoticesClient, {
      now: new Date(startedAt),
      from: formatFromHeader(APP_NAME, BRANDING_DEFAULTS.platformAddress),
      email: passkeyAddedEmail({ appName: APP_NAME, accent: BRAND_COLOR, passkeysUrl: `${SITE_URL}/settings/passkeys` }),
      remainingMs,
      send: (email) => spaced({ apiKey: RESEND_API_KEY, ...email }),
    });
    // Early too: these tell someone they are expected, some of them today.
    const spots = await runEventSpotNotices(supabase as unknown as SpotNoticesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      email: spotNoticeEmails,
    });
    const itemRun = await runEventItemNotices(supabase as unknown as ItemNoticesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      siteUrl: SITE_URL,
      email: (org) => itemNoticeEmails(org, BRANDING_DEFAULTS, SITE_URL),
      send: (email) => spaced({ apiKey: RESEND_API_KEY, ...email }),
    });
    const teamRequestRun = await runTeamRequestNotices(supabase as unknown as TeamRequestNoticesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      siteUrl: SITE_URL,
      email: (org) => teamRequestEmails(org, BRANDING_DEFAULTS, SITE_URL),
      send: (email) => spaced({ apiKey: RESEND_API_KEY, ...email }),
    });
    const familyRun = await runFamilyNotices(supabase as unknown as FamilyNoticesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      email: (org) => familyRequestEmails(org, BRANDING_DEFAULTS, SITE_URL),
      send: (email) => spaced({ apiKey: RESEND_API_KEY, ...email }),
    });
    const answerRun = await runEachAnswerNotices(supabase as unknown as AnswerNoticesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      siteUrl: SITE_URL,
      email: (org) => answerEmails(org, BRANDING_DEFAULTS),
    });
    const invitationRun = await runEventInvitations(supabase as unknown as EventInvitationsClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      siteUrl: SITE_URL,
      email: (org) => invitationEmails(org, BRANDING_DEFAULTS, SITE_URL),
      send: (email) => spaced({ apiKey: RESEND_API_KEY, ...email }),
    });
    const run = await runAnnouncementPushes(supabase as unknown as AnnouncementPushesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
      email: announcementEmails,
    });
    const comments = await runAnnouncementCommentPushes(supabase as unknown as AnnouncementCommentPushesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
    });
    // The receipts are read once, for all of them. Before the queue is sent, so an
    // email in place of a refused push goes now.
    const undelivered = await pusher.finish();
    await answerRun.settleLate(undelivered);
    await invitationRun.settleLate(undelivered);
    await itemRun.settleLate(undelivered);
    await teamRequestRun.settleLate(undelivered);
    await familyRun.settleLate(undelivered);
    const answers = answerRun.summary;
    const invitations = invitationRun.summary;
    const items = itemRun.summary;
    const teamRequests = teamRequestRun.summary;
    const family = familyRun.summary;

    const queue = await runQueuedEmails(supabase as unknown as QueuedEmailsClient, orgs, {
      now: new Date(),
      remainingMs,
      send: (email) =>
        spaced({
          apiKey: RESEND_API_KEY,
          refId: email.profile_id ?? email.id,
          idempotencyKey: email.idempotency_key,
          payload: email.payload,
        }),
    });

    // A receipt error is only known after finish(), so it is not in run.
    const pushesFailed = pusher.totals.failed > 0 || pusher.totals.unknown > 0;
    const failed = run.failed.length > 0 || run.failedItems.length > 0 || comments.failed.length > 0 ||
      comments.failedItems.length > 0 || spots.failed.length > 0 || spots.failedItems.length > 0 ||
      answers.failed.length > 0 || answers.failedItems.length > 0 ||
      invitations.failed.length > 0 || invitations.failedItems.length > 0 ||
      items.failed.length > 0 || items.failedItems.length > 0 ||
      teamRequests.failed.length > 0 || teamRequests.failedItems.length > 0 ||
      family.failed.length > 0 || family.failedItems.length > 0 ||
      queue.failed.length > 0 || queue.failedItems.length > 0 || passkeys.failed || passkeys.refused > 0;
    // One line at most, and none for a firing that did nothing.
    if (
      run.announcements > 0 || comments.comments > 0 || spots.notices > 0 || answers.notices > 0 ||
      invitations.invitations > 0 || invitations.emailsWaiting > 0 || items.notices > 0 ||
      items.emailsWaiting > 0 || teamRequests.notices > 0 || teamRequests.emailsWaiting > 0 ||
      family.notices > 0 || family.emailsWaiting > 0 || run.emailsQueued > 0 ||
      spots.emailsQueued > 0 || queue.sent > 0 || queue.expired > 0 || queue.deferred > 0 || queue.dropped > 0 ||
      passkeys.sent > 0 || passkeys.waiting > 0 || failed || pushesFailed
    ) {
      logInfo("announcement push run", {
        route: "send-announcement-pushes",
        ids: {
          announcements: run.announcements,
          comments: comments.comments,
          spotNotices: spots.notices,
          answerNotices: answers.notices,
          invitations: invitations.invitations,
          invitationEmails: invitations.emailsSent,
          invitationEmailsWaiting: invitations.emailsWaiting,
          itemNotices: items.notices,
          itemNoticeEmails: items.emailsSent,
          itemNoticeEmailsWaiting: items.emailsWaiting,
          teamRequestNotices: teamRequests.notices,
          teamRequestEmails: teamRequests.emailsSent,
          teamRequestEmailsWaiting: teamRequests.emailsWaiting,
          familyNotices: family.notices,
          familyEmails: family.emailsSent,
          familyEmailsWaiting: family.emailsWaiting,
          pushed: pusher.totals.sent,
          pushesFailed: pusher.totals.failed,
          pushesUnconfirmed: pusher.totals.unknown,
          phonesForgotten: pusher.totals.forgotten,
          orgsFailed: run.failed.length + comments.failed.length + spots.failed.length + answers.failed.length +
            invitations.failed.length + items.failed.length + teamRequests.failed.length + family.failed.length + queue.failed.length,
          announcementsFailed: run.failedItems.length,
          commentsFailed: comments.failedItems.length,
          spotNoticesFailed: spots.failedItems.length,
          answerNoticesFailed: answers.failedItems.length,
          invitationsFailed: invitations.failedItems.length,
          itemNoticesFailed: items.failedItems.length,
          teamRequestNoticesFailed: teamRequests.failedItems.length,
          familyNoticesFailed: family.failedItems.length,
          passkeyEmails: passkeys.sent,
          passkeyEmailsRefused: passkeys.refused,
          passkeyEmailsWaiting: passkeys.waiting,
          emailsQueued: run.emailsQueued + spots.emailsQueued + answers.emailsQueued,
          emailsSent: queue.sent,
          emailsUnchecked: queue.failedItems.length,
          emailsDeferred: queue.deferred,
          emailsExpired: queue.expired,
          emailsDropped: queue.dropped,
        },
      });
    }
    return new Response(JSON.stringify({ ...run, comments, spots, answers, invitations, items, teamRequests, family, passkeys, pushes: pusher.totals, queue }), {
      status: failed || pushesFailed ? 500 : 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    logError("announcement push run aborted before completion", err, { route: "send-announcement-pushes" });
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}));
