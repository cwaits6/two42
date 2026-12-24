// Sends a host's stored message: push first, then an email to everyone no push
// is known to have reached. The people were chosen by event_message_start();
// what became of each is written down as it happens, so a send that is cut off
// leaves numbers that are true.

import { forLine, MESSAGE_PARAM, messageDate, pushBody, type MessageResult } from "@/lib/events/hostMessages";
import { groupPath } from "@/lib/groups/active";
import { resolveEmailBranding } from "@/lib/email/identity";
import { sendHostMessageEmail } from "@/lib/email/hostMessage";
import { OUT_OF_TIME, type SendDeps } from "@/lib/email/send";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createServiceClient } from "@/lib/supabase/server";
import { orgTimeZoneById } from "@/lib/time/orgZone";
import { greetingName } from "@/supabase/functions/_shared/email-html";
import { createExpoPusher, type PushDevicesClient, type PushNotice } from "@/supabase/functions/_shared/expo-push";

/** The message event_message_start() stored for the signed-in host, whose org_id is the anchor of every read here. */
export interface StartedMessage {
  orgId: string;
  messageId: string;
  groupId: string;
  /** The event the link opens: the date's own row, or the series with `occurrence`. */
  eventId: string;
  occurrence: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  replyTo: string;
  host: string | null;
  message: string;
}

export interface SendRun {
  /** When the request has to be answered, in epoch ms. */
  deadline: number;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  /** For tests: how the push service and the email provider are reached. */
  fetch?: typeof fetch;
  email?: SendDeps;
}

interface Reader {
  reader_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  can_push: boolean;
  can_email: boolean;
  is_own: boolean;
  about_names: (string | null)[];
}

type Finished = { is_sent?: boolean; people: number; waiting: number; missed: number };

const EMAILS_AT_ONCE = 4;
/** How far past the deadline an email already started may run; finish() and the answer need the rest. */
const EMAIL_GRACE_MS = 5_000;
/** A send still running after this long was cut off; event_messages_sent() counts it the same way. */
const CUT_OFF_MS = 2 * 60 * 1000;
const POLL_MS = 1000;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function mark(orgId: string, messageId: string, readerIds: string[], state: string): Promise<boolean> {
  if (readerIds.length === 0) return true;
  const service = await createServiceClient();
  for (let attempt = 1; ; attempt++) {
    const { error } = await service.rpc("event_message_mark", {
      _org_id: orgId,
      _message_id: messageId,
      _reader_ids: readerIds,
      _state: state,
    });
    if (!error) return true;
    if (attempt === 2) {
      logError("Failed to record what became of a host's message", error, {
        step: "event_message_mark",
        ids: { org: orgId, message: messageId, count: readerIds.length },
      });
      return false;
    }
  }
}

/** Fixes the message's numbers; null when it reached nobody and is gone. Throws when they could not be stored. */
async function finish(orgId: string, messageId: string): Promise<MessageResult | null> {
  const service = await createServiceClient();
  const { data, error } = await service.rpc("event_message_finish", { _org_id: orgId, _message_id: messageId });
  if (error) {
    logError("Failed to finish a host's message", error, { ids: { org: orgId, message: messageId } });
    throw error;
  }
  return resultOf((data as Finished[] | null)?.[0]);
}

function resultOf(row: Finished | undefined): MessageResult | null {
  return row && row.is_sent !== false ? { sent: row.people, waiting: row.waiting, missed: row.missed } : null;
}

async function deliver(started: StartedMessage, run: SendRun): Promise<void> {
  const { orgId, messageId } = started;
  const ids = { org: orgId, message: messageId };
  const now = run.now ?? Date.now;
  const late = () => now() >= run.deadline;
  const service = await createServiceClient();
  const { data, error } = await fetchAll<Reader, { code: string }>((from, to) =>
    service
      .rpc("event_message_outbox", { _org_id: orgId, _message_id: messageId })
      .order("reader_id")
      .range(from, to),
  );
  if (error) {
    logError("Failed to read who a host's message goes to", error, { ids });
    return;
  }
  const readers = data ?? [];

  const pusher = createExpoPusher(service as unknown as PushDevicesClient, {
    accessToken: process.env.EXPO_ACCESS_TOKEN,
    fetch: run.fetch,
    remainingMs: () => run.deadline - now(),
  });
  const noticeOf = new Map<PushNotice, Reader>();
  for (const reader of readers.filter((r) => r.can_push)) {
    noticeOf.set(
      {
        profileId: reader.reader_id,
        title: started.title,
        body: pushBody(started.host, reader.is_own, reader.about_names, started.message),
        // The kind installed app versions open an event for; a new one would open nothing.
        data: {
          kind: "event_reminder",
          groupId: started.groupId,
          eventId: started.eventId,
          ...(started.occurrence ? { occurrence: started.occurrence } : {}),
          messageId,
        },
      },
      reader,
    );
  }
  const notices = [...noticeOf.keys()];
  const idsOf = (some: PushNotice[]) => some.map((notice) => notice.profileId);

  let toEmail = readers.filter((r) => !r.can_push);
  /** Readers with a push in doubt, who stay so if their email fails too. */
  const doubted = new Set<string>();
  // Marked before the push, so one that is cut off is in doubt and never sent again.
  if (await mark(orgId, messageId, idsOf(notices), "pushing")) {
    try {
      const outcomes = await pusher.pushEach(orgId, null, notices);
      const by = (...wanted: string[]) => notices.filter((_, i) => wanted.includes(outcomes[i]));
      const refused = by("refused", "gone", "no_phone", "unsent");
      await mark(orgId, messageId, idsOf(by("reached")), "pushed");
      await mark(orgId, messageId, idsOf(refused), "due");
      for (const id of idsOf(by("unknown"))) doubted.add(id);
      toEmail = [...toEmail, ...[...refused, ...by("unknown")].map((notice) => noticeOf.get(notice)!)];
    } catch (err) {
      // The phones could not be read, so nothing was pushed.
      logError("Failed to push a host's message", err, { ids });
      await mark(orgId, messageId, idsOf(notices), "due");
      toEmail = readers;
    }
  } else {
    toEmail = readers;
  }

  const [branding, timeZone] = await Promise.all([resolveEmailBranding(orgId), orgTimeZoneById(service, orgId)]);
  const link = new URLSearchParams({
    ...(started.occurrence ? { occurrence: started.occurrence } : {}),
    [MESSAGE_PARAM]: messageId,
  });
  const eventUrl = `${branding.baseUrl}${groupPath(started.groupId, `/calendar/${started.eventId}`)}?${link}`;
  const endsAt = new Date(started.endsAt);
  const expiresAt = endsAt.getTime() > now() ? endsAt : undefined;

  // An email is marked "pushing" first, so one whose result is never recorded stays readable.
  const emailAll = async (some: Reader[], inDoubt: Set<string>) => {
    const waiting = some.filter((r) => r.can_email && r.email);
    const worker = async () => {
      for (let reader = waiting.shift(); reader && !late(); reader = waiting.shift()) {
        const id = reader.reader_id;
        if (!(await mark(orgId, messageId, [id], "pushing"))) continue;
        try {
          const queued = await sendHostMessageEmail(
            {
              to: reader.email!.trim(),
              name: greetingName(reader.preferred_name, reader.first_name),
              title: started.title,
              dateLabel: messageDate(started.startsAt, timeZone),
              host: started.host,
              replyTo: started.replyTo,
              forLine: forLine(reader.is_own, reader.about_names),
              message: started.message,
              eventUrl,
              branding,
            },
            { orgId, messageId, readerId: id, expiresAt },
            { ...run.email, until: run.deadline + EMAIL_GRACE_MS },
          );
          await mark(orgId, messageId, [id], queued ? "queued" : "emailed");
        } catch (err) {
          logError("Failed to email a host's message", err, { ids: { ...ids, reader: id } });
          if (err !== OUT_OF_TIME && !inDoubt.has(id)) await mark(orgId, messageId, [id], "due");
        }
      }
    };
    await Promise.all(Array.from({ length: EMAILS_AT_ONCE }, worker));
  };
  await emailAll(toEmail, doubted);

  if (notices.length === 0) return;
  // A push the service first took and has since refused did not arrive either.
  const undelivered = await pusher.finish();
  const refusedLate = undelivered.filter(({ outcome }) => outcome !== "unknown").map(({ notice }) => notice);
  const inDoubt = undelivered.filter(({ outcome }) => outcome === "unknown").map(({ notice }) => notice);
  await mark(orgId, messageId, idsOf(refusedLate), "due");
  await mark(orgId, messageId, idsOf(inDoubt), "pushing");
  await emailAll(
    [...refusedLate, ...inDoubt].map((notice) => noticeOf.get(notice)!),
    new Set(idsOf(inDoubt)),
  );
}

/** Sends the message to everyone it was stored for. Null when the send failed for all of them. */
export async function sendHostMessage(started: StartedMessage, run: SendRun): Promise<MessageResult | null> {
  try {
    await deliver(started, run);
  } catch (err) {
    logError("A host's message stopped before everyone was handled", err, {
      ids: { org: started.orgId, message: started.messageId },
    });
  }
  return finish(started.orgId, started.messageId);
}

/**
 * The result of a message a repeated request finds: waits for a send still running, and ends one that was
 * cut off. Null when the send failed for everyone, or did not end in time.
 */
export async function hostMessageResult(orgId: string, messageId: string, run: SendRun): Promise<MessageResult | null> {
  const now = run.now ?? Date.now;
  const wait = run.wait ?? pause;
  const service = await createServiceClient();
  for (;;) {
    const { data, error } = await service
      .from("event_messages")
      .select("created_at, finished_at, people, waiting, missed")
      .eq("org_id", orgId)
      .eq("id", messageId)
      .maybeSingle();
    if (error) {
      logError("Failed to read a host's message", error, { ids: { org: orgId, message: messageId } });
      throw error;
    }
    if (!data) return null;
    if (data.finished_at) return resultOf(data as Finished);
    if (now() - Date.parse(data.created_at) > CUT_OFF_MS) return finish(orgId, messageId);
    if (now() + POLL_MS >= run.deadline) return null;
    await wait(POLL_MS);
  }
}
