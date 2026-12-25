import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { logError } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/server";
import { createExpoPusher, type ExpoPusher, type PushDevicesClient } from "@/supabase/functions/_shared/expo-push";
import {
  sendPushFirst as pushFirst,
  type PushFirstPerson,
  type PushFirstResult,
} from "@/supabase/functions/_shared/push-first";

// Push first for the notices a person's action sends from the web app: the
// open dates a leader sends, and the Supper club notices. The phones are
// readable only on the service client, so every chain is on the orgId the
// route resolved from the caller's session.

// Expo writes a receipt some seconds after it takes a message.
const RECEIPT_WAIT_MS = 5_000;
const CHOICE_CHUNK = 200;

export type PushChoiceColumn = "push_serving" | "push_supper_club";

/**
 * Of the people named, those in this church who turned the Push choice off. A
 * person with no saved choices has the starting value, on. `orgId` is the
 * church the caller already resolved.
 */
export async function pushChoiceOff(
  client: SupabaseClient<Database>,
  orgId: string,
  profileIds: readonly string[],
  column: PushChoiceColumn,
): Promise<Set<string>> {
  const off = new Set<string>();
  for (let from = 0; from < profileIds.length; from += CHOICE_CHUNK) {
    const { data, error } = await client
      .from("notification_choices")
      .select("profile_id")
      .eq("org_id", orgId)
      .eq(column, false)
      .in("profile_id", profileIds.slice(from, from + CHOICE_CHUNK));
    if (error) {
      logError("Failed to load the Push choices", error, { ids: { org: orgId } });
      throw new Error("Failed to load the Push choices");
    }
    for (const row of data ?? []) off.add(row.profile_id);
  }
  return off;
}

export interface SentFromApp {
  result: PushFirstResult;
  /** Reads what became of the pushes, and emails whoever got none after all. Run it once the caller is answered. */
  followUp: () => Promise<void>;
}

export interface SendFromAppOptions {
  /** Told once when the phones could not be read, so no push went out. The caller logs it under its own route. */
  onPushError: (err: unknown) => void;
  /** From the start of the send: when the pushes stop so the caller is answered, and when the work after it stops. */
  answerByMs?: number;
  stopByMs?: number;
  pusher?: Pick<ExpoPusher, "pushEach" | "finish">;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Sends one notice to these people of one church: a push to whoever may have
 * one, and the email to whoever no push is known to have reached. Each person
 * counts once. `orgId` is the church the route resolved from the caller's
 * session, and every person here was read inside it.
 */
export async function sendPushFirst(
  orgId: string,
  people: readonly PushFirstPerson[],
  options: SendFromAppOptions,
): Promise<SentFromApp> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let stopAt = started + (options.answerByMs ?? 40_000);

  let pusher = options.pusher;
  if (!pusher && people.some((person) => person.push)) {
    const service = await createServiceClient();
    pusher = createExpoPusher(service as unknown as PushDevicesClient, {
      accessToken: process.env.EXPO_ACCESS_TOKEN,
      remainingMs: () => stopAt - now(),
    });
  }
  // Nobody here may get a push, so nothing is asked of the push service.
  const idle: Pick<ExpoPusher, "pushEach" | "finish"> = { pushEach: async () => [], finish: async () => [] };
  const using = pusher ?? idle;

  const { result, awaitsReceipts, settle } = await pushFirst(orgId, people, {
    pusher: using,
    onPushError: options.onPushError,
  });

  const followUp = async () => {
    stopAt = started + (options.stopByMs ?? 55_000);
    if (awaitsReceipts) await sleep(RECEIPT_WAIT_MS);
    await settle(await using.finish());
  };
  return { result, followUp };
}
