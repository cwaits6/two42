// Phone notifications through Expo's push service. A run sends with push()
// and calls finish() once at its end: Expo answers a send with a ticket per
// message and only later with its receipt, so reading the receipts last gives
// them the most time. A receipt Expo has not written yet is not read again;
// the phone's next DeviceNotRegistered answer forgets it then. A receipt
// lookup that fails leaves its messages unconfirmed rather than sent.
//
// A run with a response deadline passes remainingMs: no request outlasts it,
// a batch it leaves no time for is not sent and counts as failed, and the
// receipts it leaves no time for count as unconfirmed.
//
// Runs on the service key, so every push_devices chain carries the org_id
// of the church it pushes for. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types below.

import { chunk } from "./chunk.ts";
import { logError, logWarn } from "./log.ts";

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
// Expo's limits a request.
const SEND_BATCH = 100;
const RECEIPT_BATCH = 1000;
const IN_CHUNK = 100;
/** PostgREST truncates a response at max_rows without an error. */
const PAGE = 1000;
const REQUEST_TIMEOUT_MS = 15_000;

/** What the phone app opens when the notification is tapped. */
export type PushData =
  /**
   * `occurrence` is the date's start, for one date of a repeating event. `messageId` is a host's message about
   * the date, which finds it after it moves; an app version that does not know it opens the date it was sent for.
   */
  | { kind: "event_reminder"; groupId: string; eventId: string; occurrence?: string; messageId?: string }
  | { kind: "announcement"; groupId: string; announcementId: string }
  /** `ciphertext` is the encrypted row in base64, which only the phone opens; absent when too long to carry. */
  | { kind: "message"; conversationId: string; seq: number; ciphertext?: string }
  /** The team's Serving page. */
  | { kind: "serving"; groupId: string; teamId: string }
  /** The group's Supper club page. */
  | { kind: "supper_club"; groupId: string }
  /** A request to join a team: the team's page. */
  | { kind: "team_request"; groupId: string; teamId: string }
  /** A family link someone asked for or accepted: the person's own profile, in no group. */
  | { kind: "family_request" };

/** The phone switch a kind of notification honours. The two event and announcement ones mirror the person's own choices. */
export type PushSwitch = "event_reminders" | "announcements" | "messages";

/** One notification for every phone a person has with the switch on. */
export interface PushNotice {
  profileId: string;
  /** Left out of the push when empty. */
  title: string;
  body: string;
  data: PushData;
  /**
   * What a phone whose sign-in has ended gets instead of `data`. Its keys may still be on the phone until
   * the app next runs there, so what they open is never sent to it.
   */
  signedOutData?: PushData;
  /** Lets the phone's notification service extension rewrite the text before it shows. */
  mutableContent?: boolean;
  /** Groups the phone's notifications that share it, as one conversation's messages. */
  threadId?: string;
}

type QueryError = { message: string } | null;
interface DeviceRow {
  id: string;
  profile_id: string;
  expo_push_token: string;
}

interface DevicesChain extends PromiseLike<{ data: DeviceRow[] | null; error: QueryError }> {
  eq(column: string, value: unknown): DevicesChain;
  in(column: string, values: readonly string[]): DevicesChain;
  gt(column: string, value: string): DevicesChain;
  order(column: string): DevicesChain;
  limit(count: number): DevicesChain;
}

interface ForgetChain {
  eq(column: string, value: unknown): ForgetChain;
  in(column: string, values: readonly string[]): ForgetChain;
  select(columns: string): PromiseLike<{ data: Array<{ expo_push_token: string }> | null; error: QueryError }>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface PushDevicesClient {
  from(table: "push_devices"): {
    select(columns: string): DevicesChain;
    delete(): ForgetChain;
  };
  rpc(
    fn: "push_devices_signed_in",
    args: { _org_id: string; _tokens: string[] },
  ): PromiseLike<{ data: string[] | null; error: QueryError }>;
}

/** What one push() call delivered. */
export interface PushResult {
  /** Messages Expo accepted. */
  sent: number;
  /** Messages Expo refused. A phone Expo reports gone is forgotten, not
   * failed. */
  failed: number;
  /** Messages whose send got no readable answer (a timeout, a dropped
   * connection), or, after finish(), whose receipt could not be read: Expo
   * may have delivered them, so they must not be resent. */
  unknown: number;
}

/**
 * What became of one notice across every phone it went to. reached: Expo took
 * it for at least one. unknown: it took none for sure, and may have taken
 * one. unsent: it was asked for none, or refused a whole request, so the notice
 * can be tried again. refused: it took none, and a phone is still there to try.
 * gone: every phone is no longer registered. no_phone: there was none to send to.
 */
export type PushOutcome = "reached" | "unknown" | "unsent" | "refused" | "gone" | "no_phone";

/** A notice Expo first took, whose receipts say no phone got it. */
export interface UndeliveredPush {
  notice: PushNotice;
  outcome: "unknown" | "refused" | "gone";
}

export interface PushTotals extends PushResult {
  /** Phones forgotten because Expo reported them no longer registered. */
  forgotten: number;
}

export interface ExpoPusher {
  /** Pushes to the phones with `toggle` on, or to every phone when it is null. */
  push(orgId: string, toggle: PushSwitch | null, notices: PushNotice[]): Promise<PushResult>;
  /** As push(), answering for each notice in turn instead of in total. */
  pushEach(orgId: string, toggle: PushSwitch | null, notices: PushNotice[]): Promise<PushOutcome[]>;
  /** Reads the receipts, and answers with the notices that reached nobody after all. */
  finish(): Promise<UndeliveredPush[]>;
  readonly totals: PushTotals;
}

interface Message {
  to: string;
  title?: string;
  body: string;
  data: PushData;
  sound: "default";
  mutableContent?: true;
  threadId?: string;
}

type Ticket =
  | { status: "ok"; id: string }
  | { status: "error"; details?: { error?: string } };

type Receipt = { status: "ok" } | { status: "error"; details?: { error?: string } };

function isTicket(value: unknown): value is Ticket {
  if (typeof value !== "object" || value === null) return false;
  const ticket = value as { status?: unknown; id?: unknown };
  return (ticket.status === "ok" && typeof ticket.id === "string") || ticket.status === "error";
}

function unregistered(answer: Ticket | Receipt | undefined): boolean {
  return answer?.status === "error" && answer.details?.error === "DeviceNotRegistered";
}

export function createExpoPusher(
  supabase: PushDevicesClient,
  opts: { accessToken?: string; fetch?: typeof fetch; remainingMs?: () => number } = {},
): ExpoPusher {
  const fetchFn = opts.fetch ?? fetch;
  const remaining = () => opts.remainingMs?.() ?? Infinity;
  const totals: PushTotals = { sent: 0, failed: 0, unknown: 0, forgotten: 0 };
  // Every phone a ticket or receipt can still report gone, by church.
  const pending = new Map<string, { orgId: string; token: string; notice: PushNotice }>();
  const gone = new Map<string, Set<string>>();
  // How each notice's messages stand: taken by Expo, or not and why.
  type Tally = { taken: number; unknown: number; unsent: number; refused: number; gone: number };
  const tallies = new Map<PushNotice, Tally>();
  const tally = (notice: PushNotice): Tally => {
    const found = tallies.get(notice) ?? { taken: 0, unknown: 0, unsent: 0, refused: 0, gone: 0 };
    tallies.set(notice, found);
    return found;
  };
  const outcome = ({ taken, unknown, unsent, refused, gone }: Tally): PushOutcome =>
    taken > 0
      ? "reached"
      : unknown > 0
      ? "unknown"
      : unsent > 0
      ? "unsent"
      : refused > 0
      ? "refused"
      : gone > 0
      ? "gone"
      : "no_phone";

  const forget = (orgId: string, token: string) => {
    const tokens = gone.get(orgId) ?? new Set<string>();
    tokens.add(token);
    gone.set(orgId, tokens);
  };

  /** "refused" when Expo answered with an error status, "unknown" when no
   * readable answer came back, "late" when the run's deadline left no time
   * to ask. */
  async function post<T>(url: string, body: unknown): Promise<T | "refused" | "unknown" | "late"> {
    const left = remaining();
    if (left <= 0) return "late";
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(opts.accessToken ? { Authorization: `Bearer ${opts.accessToken}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left)),
      });
      if (!response.ok) {
        logWarn("Expo push request refused", undefined, { ids: { status: response.status } });
        return "refused";
      }
      const parsed = await response.json() as { data?: T };
      return parsed.data ?? "unknown";
    } catch (err) {
      logWarn("Expo push request failed", err);
      return "unknown";
    }
  }

  async function readDevices(orgId: string, toggle: PushSwitch | null, profileIds: string[]): Promise<DeviceRow[]> {
    const rows: DeviceRow[] = [];
    for (const part of chunk(profileIds, IN_CHUNK)) {
      // Keyset, not offset: a phone switched off between pages would shift
      // the next page past a phone that is still on. Only an empty page ends
      // it, since a project can set max_rows below PAGE.
      let after: string | null = null;
      for (;;) {
        let query = supabase
          .from("push_devices")
          .select("id, profile_id, expo_push_token")
          .eq("org_id", orgId)
          .eq("is_paused", false)
          .in("profile_id", part);
        if (toggle) query = query.eq(toggle, true);
        if (after !== null) query = query.gt("id", after);
        const { data, error } = await query.order("id").limit(PAGE);
        if (error) logError("push_devices query failed", error, { ids: { org: orgId } });
        if (error) throw new Error(`push_devices query failed: ${error.message}`);
        const page = data ?? [];
        rows.push(...page);
        if (page.length === 0) break;
        after = page[page.length - 1].id;
      }
    }
    return rows;
  }

  /** The profile each of these phones belongs to now, among those in the
   * church that still take notifications, with the switch, if there is one, on. */
  async function currentOwners(orgId: string, toggle: PushSwitch | null, tokens: string[]): Promise<Map<string, string>> {
    const owners = new Map<string, string>();
    let after: string | null = null;
    for (;;) {
      let query = supabase
        .from("push_devices")
        .select("id, profile_id, expo_push_token")
        .eq("org_id", orgId)
        .eq("is_paused", false)
        .in("expo_push_token", tokens);
      if (toggle) query = query.eq(toggle, true);
      if (after !== null) query = query.gt("id", after);
      const { data, error } = await query.order("id").limit(PAGE);
      if (error) logError("push_devices query failed", error, { ids: { org: orgId } });
      if (error) throw new Error(`push_devices query failed: ${error.message}`);
      const page = data ?? [];
      for (const row of page) owners.set(row.expo_push_token, row.profile_id);
      if (page.length === 0) return owners;
      after = page[page.length - 1].id;
    }
  }

  /** Of these phones, the ones still signed in. None when it can't be told, which costs a push its text and nothing else. */
  async function signedIn(orgId: string, tokens: string[]): Promise<Set<string>> {
    if (tokens.length === 0) return new Set();
    try {
      const { data, error } = await supabase.rpc("push_devices_signed_in", { _org_id: orgId, _tokens: tokens });
      if (error) logError("push_devices_signed_in failed", error, { ids: { org: orgId } });
      return new Set(data ?? []);
    } catch (err) {
      logError("push_devices_signed_in failed", err, { ids: { org: orgId } });
      return new Set();
    }
  }

  async function send(orgId: string, toggle: PushSwitch | null, notices: PushNotice[]): Promise<PushResult> {
    const result: PushResult = { sent: 0, failed: 0, unknown: 0 };
    if (notices.length === 0) return result;
    const devices = await readDevices(orgId, toggle, [...new Set(notices.map((n) => n.profileId))]);
    const tokensOf = new Map<string, string[]>();
    for (const device of devices) {
      tokensOf.set(device.profile_id, [...(tokensOf.get(device.profile_id) ?? []), device.expo_push_token]);
    }
    const messages = notices.flatMap((notice) =>
      (tokensOf.get(notice.profileId) ?? []).map((to) => ({
        notice,
        message: {
          to,
          ...(notice.title ? { title: notice.title } : {}),
          body: notice.body,
          data: notice.data,
          sound: "default" as const,
          ...(notice.mutableContent ? { mutableContent: true as const } : {}),
          ...(notice.threadId ? { threadId: notice.threadId } : {}),
        } satisfies Message,
      }))
    );

    for (const addressed of chunk(messages, SEND_BATCH)) {
      // A phone can move to another person or church, or turn the switch
      // off, while earlier batches are sent; a sent push cannot be recalled.
      let owners: Map<string, string>;
      try {
        owners = await currentOwners(orgId, toggle, [...new Set(addressed.map((a) => a.message.to))]);
      } catch {
        result.failed += addressed.length;
        for (const a of addressed) tally(a.notice).unsent++;
        continue;
      }
      const batch = addressed.filter((a) => owners.get(a.message.to) === a.notice.profileId);
      if (batch.length === 0) continue;
      const live = await signedIn(orgId, batch.flatMap((a) => (a.notice.signedOutData ? [a.message.to] : [])));
      const tickets = await post<Ticket[]>(
        SEND_URL,
        batch.map(({ notice, message }) =>
          notice.signedOutData && !live.has(message.to) ? { ...message, data: notice.signedOutData } : message
        ),
      );
      if (tickets === "refused" || tickets === "late") {
        result.failed += batch.length;
        for (const a of batch) tally(a.notice).unsent++;
        continue;
      }
      if (tickets === "unknown" || !Array.isArray(tickets) || tickets.length !== batch.length) {
        result.unknown += batch.length;
        for (const a of batch) tally(a.notice).unknown++;
        continue;
      }
      tickets.forEach((ticket, i) => {
        const { notice, message } = batch[i];
        // A malformed ticket may still stand for an accepted message.
        if (!isTicket(ticket)) {
          result.unknown++;
          tally(notice).unknown++;
        } else if (ticket.status === "ok") {
          result.sent++;
          tally(notice).taken++;
          pending.set(ticket.id, { orgId, token: message.to, notice });
        } else if (unregistered(ticket)) {
          forget(orgId, message.to);
          tally(notice).gone++;
        } else {
          result.failed++;
          tally(notice).refused++;
        }
      });
    }
    totals.sent += result.sent;
    totals.failed += result.failed;
    totals.unknown += result.unknown;
    return result;
  }

  return {
    totals,

    push: send,

    async pushEach(orgId, toggle, notices) {
      await send(orgId, toggle, notices);
      return notices.map((notice) => outcome(tally(notice)));
    },

    async finish() {
      let undelivered = 0;
      let goneAfterSend = 0;
      let unread = 0;
      const doubted = new Set<PushNotice>();
      for (const ids of chunk([...pending.keys()], RECEIPT_BATCH)) {
        const answer = await post<Record<string, Receipt>>(RECEIPTS_URL, { ids });
        if (typeof answer === "string") {
          unread += ids.length;
          continue;
        }
        const receipts = answer;
        for (const id of ids) {
          const ticket = pending.get(id)!;
          const receipt = receipts[id];
          if (unregistered(receipt)) {
            forget(ticket.orgId, ticket.token);
            goneAfterSend++;
            const t = tally(ticket.notice);
            t.taken--;
            t.gone++;
            doubted.add(ticket.notice);
          } else if (receipt?.status === "error") {
            undelivered++;
            const t = tally(ticket.notice);
            t.taken--;
            t.refused++;
            doubted.add(ticket.notice);
          }
        }
      }
      pending.clear();
      totals.sent -= goneAfterSend;
      if (unread > 0) {
        totals.sent -= unread;
        totals.unknown += unread;
        logWarn("Expo push receipts could not be read", undefined, { ids: { count: unread } });
      }
      if (undelivered > 0) {
        // Expo accepted these, then the phone's push service refused them
        // (bad credentials, rate limits, oversized messages).
        totals.sent -= undelivered;
        totals.failed += undelivered;
        logWarn("Expo push receipts reported undelivered pushes", undefined, { ids: { count: undelivered } });
      }

      for (const [orgId, tokens] of gone) {
        for (const part of chunk([...tokens], IN_CHUNK)) {
          // Counted by the rows deleted: a phone that moved to another church
          // since is not this church's to forget.
          const { data, error } = await supabase
            .from("push_devices")
            .delete()
            .eq("org_id", orgId)
            .in("expo_push_token", part)
            .select("expo_push_token");
          if (error) logError("push_devices delete failed", error, { ids: { org: orgId } });
          else totals.forgotten += data?.length ?? 0;
        }
      }
      gone.clear();

      const reachedNobody = [...doubted].flatMap((notice): UndeliveredPush[] => {
        const result = outcome(tally(notice));
        if (result === "reached" || result === "no_phone") return [];
        return [{ notice, outcome: result === "unsent" ? "refused" : result }];
      });
      tallies.clear();
      return reachedNobody;
    },
  };
}
