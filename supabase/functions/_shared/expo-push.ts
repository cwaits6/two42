// Phone notifications through Expo's push service. A run sends with push()
// and calls finish() once at its end: Expo answers a send with a ticket per
// message and only later with its receipt, so reading the receipts last gives
// them the most time. A receipt Expo has not written yet is not read again;
// the phone's next DeviceNotRegistered answer forgets it then.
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
  | { kind: "event_reminder"; groupId: string; eventId: string }
  | { kind: "announcement"; groupId: string; announcementId: string };

/** The phone switch a kind of notification honours. */
export type PushSwitch = "event_reminders" | "announcements";

/** One notification for every phone a person has with the switch on. */
export interface PushNotice {
  profileId: string;
  title: string;
  body: string;
  data: PushData;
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

interface ForgetChain extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): ForgetChain;
  in(column: string, values: readonly string[]): ForgetChain;
}

/** The narrow slice of the Supabase client this module needs. */
export interface PushDevicesClient {
  from(table: "push_devices"): {
    select(columns: string): DevicesChain;
    delete(): ForgetChain;
  };
}

/** What one push() call delivered. */
export interface PushResult {
  /** Messages Expo accepted. */
  sent: number;
  /** Messages Expo refused. A phone Expo reports gone is forgotten, not
   * failed. */
  failed: number;
  /** Messages whose send got no readable answer (a timeout, a dropped
   * connection): Expo may have accepted them, so they must not be resent. */
  unknown: number;
}

export interface PushTotals extends PushResult {
  /** Phones forgotten because Expo reported them no longer registered. */
  forgotten: number;
}

export interface ExpoPusher {
  push(orgId: string, toggle: PushSwitch, notices: PushNotice[]): Promise<PushResult>;
  finish(): Promise<void>;
  readonly totals: PushTotals;
}

interface Message {
  to: string;
  title: string;
  body: string;
  data: PushData;
  sound: "default";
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
  opts: { accessToken?: string; fetch?: typeof fetch } = {},
): ExpoPusher {
  const fetchFn = opts.fetch ?? fetch;
  const totals: PushTotals = { sent: 0, failed: 0, unknown: 0, forgotten: 0 };
  // Every phone a ticket or receipt can still report gone, by church.
  const pending = new Map<string, { orgId: string; token: string }>();
  const gone = new Map<string, Set<string>>();

  const forget = (orgId: string, token: string) => {
    const tokens = gone.get(orgId) ?? new Set<string>();
    tokens.add(token);
    gone.set(orgId, tokens);
  };

  /** "refused" when Expo answered with an error status, "unknown" when no
   * readable answer came back. */
  async function post<T>(url: string, body: unknown): Promise<T | "refused" | "unknown"> {
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(opts.accessToken ? { Authorization: `Bearer ${opts.accessToken}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

  async function readDevices(orgId: string, toggle: PushSwitch, profileIds: string[]): Promise<DeviceRow[]> {
    const rows: DeviceRow[] = [];
    for (const part of chunk(profileIds, IN_CHUNK)) {
      // Keyset, not offset: a phone switched off between pages would shift
      // the next page past a phone that is still on.
      let after: string | null = null;
      for (;;) {
        let query = supabase
          .from("push_devices")
          .select("id, profile_id, expo_push_token")
          .eq("org_id", orgId)
          .eq(toggle, true)
          .in("profile_id", part);
        if (after !== null) query = query.gt("id", after);
        const { data, error } = await query.order("id").limit(PAGE);
        if (error) logError("push_devices query failed", error, { ids: { org: orgId } });
        if (error) throw new Error(`push_devices query failed: ${error.message}`);
        const page = data ?? [];
        rows.push(...page);
        if (page.length < PAGE) break;
        after = page[page.length - 1].id;
      }
    }
    return rows;
  }

  return {
    totals,

    async push(orgId, toggle, notices) {
      const result: PushResult = { sent: 0, failed: 0, unknown: 0 };
      if (notices.length === 0) return result;
      const devices = await readDevices(orgId, toggle, [...new Set(notices.map((n) => n.profileId))]);
      const tokensOf = new Map<string, string[]>();
      for (const device of devices) {
        tokensOf.set(device.profile_id, [...(tokensOf.get(device.profile_id) ?? []), device.expo_push_token]);
      }
      const messages: Message[] = notices.flatMap((notice) =>
        (tokensOf.get(notice.profileId) ?? []).map((to) => ({
          to,
          title: notice.title,
          body: notice.body,
          data: notice.data,
          sound: "default" as const,
        }))
      );

      for (const batch of chunk(messages, SEND_BATCH)) {
        const tickets = await post<Ticket[]>(SEND_URL, batch);
        if (tickets === "refused") {
          result.failed += batch.length;
          continue;
        }
        if (tickets === "unknown" || !Array.isArray(tickets) || tickets.length !== batch.length) {
          result.unknown += batch.length;
          continue;
        }
        tickets.forEach((ticket, i) => {
          // A malformed ticket may still stand for an accepted message.
          if (!isTicket(ticket)) {
            result.unknown++;
          } else if (ticket.status === "ok") {
            result.sent++;
            pending.set(ticket.id, { orgId, token: batch[i].to });
          } else if (unregistered(ticket)) {
            forget(orgId, batch[i].to);
          } else {
            result.failed++;
          }
        });
      }
      totals.sent += result.sent;
      totals.failed += result.failed;
      totals.unknown += result.unknown;
      return result;
    },

    async finish() {
      let undelivered = 0;
      let goneAfterSend = 0;
      for (const ids of chunk([...pending.keys()], RECEIPT_BATCH)) {
        const answer = await post<Record<string, Receipt>>(RECEIPTS_URL, { ids });
        const receipts = typeof answer === "string" ? null : answer;
        for (const id of ids) {
          const ticket = pending.get(id)!;
          const receipt = receipts?.[id];
          if (unregistered(receipt)) {
            forget(ticket.orgId, ticket.token);
            goneAfterSend++;
          } else if (receipt?.status === "error") undelivered++;
        }
      }
      pending.clear();
      totals.sent -= goneAfterSend;
      if (undelivered > 0) {
        // Expo accepted these, then the phone's push service refused them
        // (bad credentials, rate limits, oversized messages).
        totals.sent -= undelivered;
        totals.failed += undelivered;
        logWarn("Expo push receipts reported undelivered pushes", undefined, { ids: { count: undelivered } });
      }

      for (const [orgId, tokens] of gone) {
        for (const part of chunk([...tokens], IN_CHUNK)) {
          const { error } = await supabase
            .from("push_devices")
            .delete()
            .eq("org_id", orgId)
            .in("expo_push_token", part);
          if (error) logError("push_devices delete failed", error, { ids: { org: orgId } });
          else totals.forgotten += part.length;
        }
      }
      gone.clear();
    },
  };
}
