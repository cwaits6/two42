import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEventNoticeEmail } from "@/lib/email/eventNotice";
import { resolveEmailBranding, type EmailBranding } from "@/lib/email/identity";
import type { SendResult } from "@/lib/email/send";
import { noticePush, type Notice, type NoticeReader } from "@/lib/events/noticeText";
import { logError } from "@/lib/log";
import type { Database } from "@/lib/supabase/database.types";
import { chunk } from "@/supabase/functions/_shared/chunk";
import {
  createExpoPusher,
  type ExpoPusher,
  type PushDevicesClient,
  type PushNotice,
  type PushOutcome,
} from "@/supabase/functions/_shared/expo-push";

/** Emails sent at a time; Resend's own rate limit is waited out in sendEmail(). */
const EMAILS_AT_ONCE = 4;
const MARK_CHUNK = 500;
// Expo writes a receipt some seconds after it takes a message.
const RECEIPT_WAIT_MS = 5_000;

type PushState = Database["public"]["Tables"]["event_notice_readers"]["Row"]["push"];
type EmailState = "sent" | "queued" | "failed";

export interface SendNoticeDeps {
  pusher?: Pick<ExpoPusher, "pushEach" | "finish">;
  email?: typeof sendEventNoticeEmail;
  branding?: (orgId: string) => Promise<EmailBranding>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** From the start of the request: when the host is answered, and when the work after it stops. */
  answerByMs: number;
  stopByMs: number;
}

export interface SentNotice {
  /** Someone was not told who should have been, as far as is known now. */
  missed: boolean;
  /** Reads what became of the pushes, and emails whoever got none after all. The host hears nothing of it. */
  followUp: () => Promise<void>;
}

const canEmail = (reader: NoticeReader): reader is NoticeReader & { email: string } => reader.email_on && !!reader.email?.trim();

function pushNotice(notice: Notice, reader: NoticeReader, eventId: string): PushNotice {
  const { event_id: opens = eventId } = reader.facts;
  const occurrence = notice.action === "delete" && notice.scope === "date" ? reader.facts.starts : reader.facts.occurrence;
  return {
    profileId: reader.profile_id,
    ...noticePush(notice, reader),
    // The kind every installed app opens an event from. After a delete it opens the usual page for an event that is gone.
    data: {
      kind: "event_reminder",
      groupId: notice.group_id,
      eventId: opens,
      ...(occurrence ? { occurrence: new Date(occurrence).toISOString() } : {}),
    },
  };
}

/**
 * Sends one notice that event_act() recorded: a push first, and an email to whoever no push is known to
 * have reached. Each person is marked before a push goes out, so one that may have gone is never sent again.
 * `client` is a service client; `orgId` is the signed-in host's own church.
 */
export async function sendNotice(
  client: SupabaseClient<Database>,
  { orgId, noticeId, eventId }: { orgId: string; noticeId: string; eventId: string },
  deps: SendNoticeDeps,
): Promise<SentNotice> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let stopAt = started + deps.answerByMs;
  const left = () => stopAt - now();
  const ids = { org: orgId, notice: noticeId };
  const nothing: SentNotice = { missed: false, followUp: async () => {} };

  const { data, error } = await client.rpc("event_notice_outbox", { _org_id: orgId, _notice_id: noticeId });
  if (error) {
    logError("Failed to read whom to tell about an event", error, { route: "/api/events/[id]/act", step: "event_notice_outbox", ids });
    return { ...nothing, missed: true };
  }
  const notice = data as unknown as Notice | null;
  if (!notice) return nothing;

  /** Answers whether it was stored for all of them. */
  const mark = async (readers: readonly NoticeReader[], state: { push?: PushState; email?: EmailState }): Promise<boolean> => {
    let stored = true;
    for (const part of chunk([...readers], MARK_CHUNK)) {
      const marked = await client.rpc("event_notice_mark", {
        _org_id: orgId,
        _notice_id: noticeId,
        _profile_ids: part.map((reader) => reader.profile_id),
        ...(state.push ? { _push: state.push } : {}),
        ...(state.email ? { _email: state.email } : {}),
      });
      if (marked.error) {
        stored = false;
        logError("Failed to record how a notice about an event went", marked.error, { route: "/api/events/[id]/act", step: "event_notice_mark", ids });
      }
    }
    return stored;
  };

  const pusher =
    deps.pusher ??
    createExpoPusher(client as unknown as PushDevicesClient, {
      accessToken: process.env.EXPO_ACCESS_TOKEN,
      remainingMs: left,
    });
  const pushed = new Map<PushNotice, NoticeReader>();
  const reached = new Set<NoticeReader>();

  const push = async () => {
    const readers = notice.readers.filter((reader) => reader.push_on);
    if (readers.length === 0) return;
    // First, so a request cut off during the push leaves it as "may have reached them".
    if (!(await mark(readers, { push: "unsure" }))) return;
    const notices = readers.map((reader) => pushNotice(notice, reader, eventId));
    let outcomes: PushOutcome[];
    try {
      outcomes = await pusher.pushEach(orgId, null, notices);
    } catch (err) {
      // Thrown before anything was sent: the phones could not be read.
      logError("Pushes about an event were not sent", err, { route: "/api/events/[id]/act", step: "push", ids });
      outcomes = readers.map(() => "unsent");
    }
    const by = (wanted: PushOutcome[]) => readers.filter((_, i) => wanted.includes(outcomes[i]));
    readers.forEach((reader, i) => {
      if (outcomes[i] !== "reached") return;
      reached.add(reader);
      pushed.set(notices[i], reader);
    });
    await mark(by(["reached"]), { push: "reached" });
    await mark(by(["refused", "gone", "unsent"]), { push: "refused" });
    await mark(by(["no_phone"]), { push: "none" });
  };

  let branding: (EmailBranding & { orgId: string }) | null = null;
  /** Emails these readers, and answers whether every email went or waits for the daily limit. */
  const emailAll = async (readers: (NoticeReader & { email: string })[]): Promise<boolean> => {
    if (readers.length === 0) return true;
    branding ??= { ...(await (deps.branding ?? resolveEmailBranding)(orgId)), orgId };
    let allWent = true;
    for (const part of chunk(readers, EMAILS_AT_ONCE)) {
      const states = await Promise.all(
        part.map(async (reader): Promise<EmailState> => {
          if (left() <= 0) return "failed";
          try {
            const result: SendResult = await (deps.email ?? sendEventNoticeEmail)(notice, noticeId, reader, branding!);
            if (result.error) logError("Email about an event was not sent", result.error, { route: "/api/events/[id]/act", step: "email", ids });
            return result.error ? "failed" : result.queued ? "queued" : "sent";
          } catch (err) {
            logError("Email about an event was not sent", err, { route: "/api/events/[id]/act", step: "email", ids });
            return "failed";
          }
        }),
      );
      for (const state of ["sent", "queued", "failed"] as const) {
        await mark(part.filter((_, i) => states[i] === state), { email: state });
      }
      if (states.includes("failed")) allWent = false;
    }
    return allWent;
  };

  await push();
  const missed = !(await emailAll(notice.readers.filter((reader) => !reached.has(reader)).filter(canEmail)));
  const finished = await client.rpc("event_notice_finish", { _org_id: orgId, _notice_id: noticeId, _missed: missed });
  if (finished.error) {
    logError("Failed to close a notice about an event", finished.error, { route: "/api/events/[id]/act", step: "event_notice_finish", ids });
  }

  const followUp = async () => {
    if (pushed.size === 0) return;
    stopAt = started + deps.stopByMs;
    await sleep(RECEIPT_WAIT_MS);
    const undelivered = (await pusher.finish()).flatMap(({ notice: sent, outcome }) => {
      const reader = pushed.get(sent);
      return reader ? [{ reader, outcome }] : [];
    });
    await mark(undelivered.filter(({ outcome }) => outcome === "unknown").map(({ reader }) => reader), { push: "unsure" });
    await mark(undelivered.filter(({ outcome }) => outcome !== "unknown").map(({ reader }) => reader), { push: "refused" });
    await emailAll(undelivered.map(({ reader }) => reader).filter(canEmail));
  };
  return { missed, followUp };
}
