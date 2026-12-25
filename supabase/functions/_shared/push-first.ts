// Push first, for a notice that goes out once with no sent record: a person a
// push reaches on any phone gets no email, and everyone else gets the email
// when they may have one. Each push is sent once, so a push whose result is
// unknown is never sent again; its person gets the email by the same rule.
//
// Pure: the caller decides who may get a push and who an email, and brings the
// pusher and each person's email. Used by the monthly open dates and by the
// web app's serving and Supper club sends.

import type { ExpoPusher, PushNotice, PushOutcome, UndeliveredPush } from "./expo-push.ts";

/** sent: accepted. queued: kept to send once the daily email limit resets. failed: neither. */
export type EmailState = "sent" | "queued" | "failed";

export interface PushFirstPerson {
  profileId: string;
  /** Null when no push may go to them: no account, or their Push choice is off. */
  push: PushNotice | null;
  /** Null when no email may go to them: no address, or their Email choice is off. */
  email: (() => Promise<EmailState>) | null;
}

export interface PushFirstResult {
  /** People told by a push or by an email, each once. */
  told: number;
  /** People whose email waits for the daily limit. */
  queued: number;
  /** People who should have had it and were not told, as far as is known now. */
  missed: number;
  /** Of those missed, the people a push may have reached all the same. */
  unconfirmed: number;
}

export interface PushFirstSend {
  result: PushFirstResult;
  /** Whether Expo took a push whose receipt is still to be read. */
  awaitsReceipts: boolean;
  /**
   * Emails whoever the pusher's finish() says got no push after all. It
   * changes no number: the result has been shown by then.
   */
  settle: (undelivered: readonly UndeliveredPush[]) => Promise<void>;
}

export interface PushFirstDeps {
  pusher: Pick<ExpoPusher, "pushEach">;
  /** Told once when the phones could not be read, so no push went out. */
  onPushError?: (err: unknown) => void;
}

async function mail(person: PushFirstPerson): Promise<EmailState> {
  try {
    return await person.email!();
  } catch {
    return "failed";
  }
}

/** `orgId` is the church every person here belongs to, which the caller resolved. */
export async function sendPushFirst(
  orgId: string,
  people: readonly PushFirstPerson[],
  deps: PushFirstDeps,
): Promise<PushFirstSend> {
  const result: PushFirstResult = { told: 0, queued: 0, missed: 0, unconfirmed: 0 };
  const pushed = people.filter((person) => person.push);
  const outcomes = new Map<PushFirstPerson, PushOutcome>();
  const taken = new Map<PushNotice, PushFirstPerson>();

  if (pushed.length > 0) {
    let answers: PushOutcome[];
    try {
      answers = await deps.pusher.pushEach(orgId, null, pushed.map((person) => person.push!));
    } catch (err) {
      deps.onPushError?.(err);
      answers = pushed.map(() => "unsent");
    }
    pushed.forEach((person, i) => {
      outcomes.set(person, answers[i]);
      if (answers[i] === "reached") taken.set(person.push!, person);
    });
  }

  for (const person of people) {
    const outcome = outcomes.get(person);
    if (outcome === "reached") {
      result.told++;
      continue;
    }
    if (person.email) {
      const state = await mail(person);
      if (state === "sent") {
        result.told++;
        continue;
      }
      if (state === "queued") {
        result.queued++;
        continue;
      }
    } else if (outcome === undefined || outcome === "no_phone") {
      // Nothing could reach them before the send began, so they are not counted.
      continue;
    }
    result.missed++;
    if (outcome === "unknown") result.unconfirmed++;
  }

  const settle = async (undelivered: readonly UndeliveredPush[]) => {
    for (const { notice } of undelivered) {
      const person = taken.get(notice);
      if (person?.email) await mail(person);
    }
  };
  return { result, awaitsReceipts: taken.size > 0, settle };
}
