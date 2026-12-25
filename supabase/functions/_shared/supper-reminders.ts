// The Supper club reminder run. Each firing reads a church's suppers in
// groups with the Supper club on, works out which are due (see
// supper-reminder-due.ts), and claims each supper's reminders through
// supper_reminder_claim() before anything is mailed. The sent record keeps it
// to one reminder per person per supper date.
//
// Push first: a person a push reaches on any phone gets no email. Everyone
// else gets the email when their Supper club Email choice is on. pushed_at is
// written before a push goes out, so one whose result is unknown is never
// pushed again. Resend's rate limit and quota stop the emails of a firing;
// its pushes go on.
//
// The email carries the host's address, so its recipients come only from the
// claim, which reads the seats at that supper's table in that church, and
// every other read here is a chain on the org_id the listActiveOrgs() read
// resolved. Free of any supabase-js import so it can be unit tested offline.

import { chunk } from "./chunk.ts";
import { formatAddress, partyName } from "./supper-labels.ts";
import { type DueSupper, supperReadWindow, dueSuppers, type ReminderSupperRow } from "./supper-reminder-due.ts";
import { greetingName } from "./email-html.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";
import type { SendOutcome } from "./serving-hourly.ts";
import { logError } from "./log.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice, PushOutcome } from "./expo-push.ts";
import { supperPushNotice, supperReminderPush } from "./supper-push.ts";

type QueryError = { message: string } | null;
type Result<T> = PromiseLike<{ data: T[] | null; error: QueryError }>;

interface Chain<T> extends Result<T> {
  eq(column: string, value: unknown): Chain<T>;
  in(column: string, values: readonly string[]): Chain<T>;
  is(column: string, value: null): Chain<T>;
  gte(column: string, value: string): Chain<T>;
  lt(column: string, value: string): Chain<T>;
  order(column: string): Chain<T>;
  range(from: number, to: number): Chain<T>;
}

/** PostgREST truncates a response at max_rows without an error. */
const PAGE = 1000;

interface SettleChain extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): SettleChain;
  in(column: string, values: readonly unknown[]): SettleChain;
}

export interface SupperClaimRow {
  profile_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  /** An address on file, and the Supper club Email choice on. */
  email_on: boolean;
  /** An account, and the Supper club Push choice on. */
  push_on: boolean;
  /** An earlier firing may have pushed to them. */
  was_pushed: boolean;
}

interface AddressRow {
  address_line1: string;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
}

/** The narrow slice of the Supabase client this module needs. */
export interface SupperRemindersClient {
  from(table: "group_settings"): { select(columns: string): Chain<{ group_id: string }> };
  from(table: "supper_rotations"): {
    select(columns: string): Chain<{ id: string; title: string; bring_list_enabled: boolean }>;
  };
  from(table: "suppers"): { select(columns: string): Chain<ReminderSupperRow> };
  from(table: "supper_seats"): { select(columns: string): Chain<{ party_id: string }> };
  from(table: "supper_party_members"): { select(columns: string): Chain<{ party_id: string; profile_id: string }> };
  from(table: "profiles"): {
    select(columns: string): Chain<{ id: string; first_name: string | null; preferred_name: string | null }>;
  };
  from(table: "supper_replies"): { select(columns: string): Chain<{ profile_id: string }> };
  from(table: "supper_party_addresses"): { select(columns: string): Chain<AddressRow> };
  from(table: "supper_contributions"): { select(columns: string): Chain<{ party_id: string; item: string }> };
  from(table: "supper_reminder_sends"): { update(values: Record<string, unknown>): SettleChain };
  rpc(
    fn: "supper_reminder_claim",
    args: { _org_id: string; _supper_id: string; _supper_date: string; _starts_at: string; _host_party_id: string | null },
  ): PromiseLike<{ data: SupperClaimRow[] | null; error: QueryError }>;
}

/** What one reminder email says. */
export interface SupperDetails {
  rotationTitle: string;
  hostNames: string | null;
  address: string | null;
  /** First names of the people at the table who have not said Not going. */
  coming: string[];
}

export interface SupperReminder {
  orgId: string;
  supper: DueSupper;
  details: SupperDetails;
  profileId: string;
  email: string;
  firstName: string | null;
  preferredName: string | null;
  /** What the person's party brings, when the host has said. */
  bringing: string | null;
}

interface RotationInfo {
  title: string;
  bringList: boolean;
}

export interface SupperRemindersDeps {
  now: Date;
  /** Milliseconds since the firing started. */
  elapsed(): number;
  /** No new supper or send is started once this much of the firing has gone. */
  budgetMs: number;
  /** The emails that follow a push its receipt says nobody got stop once this much has gone. */
  receiptBudgetMs: number;
  sender(org: Org): (reminder: SupperReminder) => Promise<SendOutcome>;
  pusher: Pick<ExpoPusher, "pushEach" | "finish">;
}

export interface SupperRemindersSummary extends ReturnType<typeof summarize> {
  due: number;
  budgetExhausted: boolean;
  /** Emails stopped for the rest of the firing; pushes went on. */
  rateLimited: boolean;
}

const SETTLE_CHUNK = 100;

function failed(what: string, error: { message: string }, orgId: string): never {
  logError("supper reminder query failed", error, { step: what, ids: { org: orgId } });
  throw new Error(`${what} query failed: ${error.message}`);
}

/** The suppers in this church that could be due: running rotations, groups with the Supper club on. */
export async function readSuppers(
  supabase: SupperRemindersClient,
  orgId: string,
  now: Date,
): Promise<{ rows: ReminderSupperRow[]; rotations: Map<string, RotationInfo> }> {
  const none = { rows: [], rotations: new Map<string, RotationInfo>() };
  const { data: on, error: onError } = await supabase
    .from("group_settings")
    .select("group_id")
    .eq("org_id", orgId)
    .eq("supper_club_enabled", true);
  if (onError) failed("group_settings", onError, orgId);
  const groupIds = (on ?? []).map((row) => row.group_id);
  if (groupIds.length === 0) return none;

  const { data: rotations, error: rotationsError } = await supabase
    .from("supper_rotations")
    .select("id, title, bring_list_enabled")
    .eq("org_id", orgId)
    .eq("status", "published")
    .in("group_id", groupIds);
  if (rotationsError) failed("supper_rotations", rotationsError, orgId);
  const running = new Map((rotations ?? []).map((s) => [s.id, { title: s.title, bringList: s.bring_list_enabled }]));
  if (running.size === 0) return none;

  const window = supperReadWindow(now);
  const rows: ReminderSupperRow[] = [];
  for (let from = 0;; from += PAGE) {
    const { data: suppers, error: suppersError } = await supabase
      .from("suppers")
      .select("id, group_id, rotation_id, table_id, starts_at, host_party_id")
      .eq("org_id", orgId)
      .in("rotation_id", [...running.keys()])
      .gte("starts_at", window.from)
      .lt("starts_at", window.to)
      .order("id")
      .range(from, from + PAGE - 1);
    if (suppersError) failed("suppers", suppersError, orgId);
    rows.push(...(suppers ?? []));
    if ((suppers ?? []).length < PAGE) return { rows, rotations: running };
  }
}

/** Who is at the supper's table, who hosts it and where, and what each guest brings. */
async function readDetails(
  supabase: SupperRemindersClient,
  orgId: string,
  supper: DueSupper,
  rotation: RotationInfo,
): Promise<{ details: SupperDetails; bringing: Map<string, string> }> {
  const { data: seats, error: seatsError } = await supabase
    .from("supper_seats")
    .select("party_id")
    .eq("org_id", orgId)
    .eq("table_id", supper.tableId)
    .is("left_at", null);
  if (seatsError) failed("supper_seats", seatsError, orgId);
  const partyIds = (seats ?? []).map((s) => s.party_id);

  const { data: members, error: membersError } = partyIds.length
    ? await supabase
      .from("supper_party_members")
      .select("party_id, profile_id")
      .eq("org_id", orgId)
      .in("party_id", partyIds)
    : { data: [], error: null };
  if (membersError) failed("supper_party_members", membersError, orgId);
  const profileIds = (members ?? []).map((m) => m.profile_id);

  const { data: people, error: peopleError } = profileIds.length
    ? await supabase
      .from("profiles")
      .select("id, first_name, preferred_name")
      .eq("org_id", orgId)
      .in("id", profileIds)
    : { data: [], error: null };
  if (peopleError) failed("profiles", peopleError, orgId);
  const nameOf = new Map((people ?? []).map((p) => [p.id, greetingName(p.preferred_name, p.first_name) ?? ""]));

  const { data: notGoing, error: repliesError } = await supabase
    .from("supper_replies")
    .select("profile_id")
    .eq("org_id", orgId)
    .eq("supper_id", supper.supperId)
    .eq("status", "not_going");
  if (repliesError) failed("supper_replies", repliesError, orgId);
  const away = new Set((notGoing ?? []).map((r) => r.profile_id));

  let address: string | null = null;
  if (supper.hostPartyId) {
    const { data: rows, error: addressError } = await supabase
      .from("supper_party_addresses")
      .select("address_line1, address_line2, city, state, postal_code")
      .eq("org_id", orgId)
      .eq("party_id", supper.hostPartyId);
    if (addressError) failed("supper_party_addresses", addressError, orgId);
    address = rows?.[0] ? formatAddress(rows[0]) : null;
  }

  const bringing = new Map<string, string>();
  if (rotation.bringList) {
    const { data: items, error: itemsError } = await supabase
      .from("supper_contributions")
      .select("party_id, item")
      .eq("org_id", orgId)
      .eq("supper_id", supper.supperId);
    if (itemsError) failed("supper_contributions", itemsError, orgId);
    const itemOf = new Map((items ?? []).map((c) => [c.party_id, c.item]));
    for (const m of members ?? []) {
      const item = m.party_id === supper.hostPartyId ? undefined : itemOf.get(m.party_id);
      if (item) bringing.set(m.profile_id, item);
    }
  }

  const ordered = members ?? [];
  const details = {
    rotationTitle: rotation.title,
    hostNames:
      partyName(
        ordered.filter((m) => m.party_id === supper.hostPartyId).map((m) => nameOf.get(m.profile_id) ?? "").filter(Boolean),
      ) || null,
    address,
    coming: ordered
      .filter((m) => !away.has(m.profile_id))
      .map((m) => nameOf.get(m.profile_id) ?? "")
      .filter(Boolean),
  };
  return { details, bringing };
}

/** A push Expo took, to come back to if its receipt says nobody got it. */
interface Pushed {
  org: Org;
  supper: DueSupper;
  row: SupperClaimRow;
  reminder: SupperReminder;
}

export async function runSupperReminders(
  supabase: SupperRemindersClient,
  orgs: Org[],
  deps: SupperRemindersDeps,
): Promise<SupperRemindersSummary> {
  let due = 0;
  let budgetExhausted = false;
  // Stops the emails alone: pushes go through Expo, which this says nothing about.
  let rateLimited = false;
  const outOfTime = () => deps.elapsed() >= deps.budgetMs;
  const pushedNotices = new Map<PushNotice, Pushed>();

  /** Updates these people's rows for one supper; reports each error. */
  async function update(
    orgId: string,
    supper: DueSupper,
    values: Record<string, unknown>,
    ids: string[],
    fail: (error: string) => void,
  ): Promise<boolean> {
    let stored = true;
    for (const part of chunk(ids, SETTLE_CHUNK)) {
      const { error } = await supabase
        .from("supper_reminder_sends")
        .update(values)
        .eq("org_id", orgId)
        .eq("supper_id", supper.supperId)
        .eq("supper_date", supper.supperDate)
        .in("profile_id", part);
      if (error) {
        stored = false;
        logError("supper_reminder_sends update failed", error, { ids: { org: orgId, supper: supper.supperId } });
        fail(`supper_reminder_sends update failed: ${error.message}`);
      }
    }
    return stored;
  }

  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    if (budgetExhausted) return { sent: 0, sendFailures: 0 };

    const { rows, rotations } = await readSuppers(supabase, org.id, deps.now);
    const suppers = dueSuppers(rows, org.timezone, deps.now);
    due += suppers.length;

    let sent = 0;
    let sendFailures = 0;
    const itemFailures: ItemFailure[] = [];
    const send = deps.sender(org);

    for (const supper of suppers) {
      if (budgetExhausted) break;
      if (outOfTime()) {
        budgetExhausted = true;
        break;
      }
      const fail = (error: string) => itemFailures.push({ item: supper.supperId, error });

      const { data: claimed, error: claimError } = await supabase.rpc("supper_reminder_claim", {
        _org_id: org.id,
        _supper_id: supper.supperId,
        _supper_date: supper.supperDate,
        _starts_at: supper.startIso,
        _host_party_id: supper.hostPartyId,
      });
      if (claimError) {
        fail(`supper_reminder_claim failed: ${claimError.message}`);
        continue;
      }
      const queue = claimed ?? [];
      if (queue.length === 0) continue;

      const sentIds: string[] = [];
      const releasedIds: string[] = [];
      let read: { details: SupperDetails; bringing: Map<string, string> } | null = null;
      try {
        read = await readDetails(supabase, org.id, supper, rotations.get(supper.rotationId) ?? { title: "", bringList: false });
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
        releasedIds.push(...queue.map((row) => row.profile_id));
      }

      const reminderOf = (row: SupperClaimRow): SupperReminder => ({
        orgId: org.id,
        supper,
        details: read!.details,
        profileId: row.profile_id,
        email: row.email ?? "",
        firstName: row.first_name,
        preferredName: row.preferred_name,
        bringing: read!.bringing.get(row.profile_id) ?? null,
      });

      const reached = new Set<SupperClaimRow>();
      // Every phone was refused, so a later firing may try again.
      const refused = new Set<SupperClaimRow>();
      const held = new Set<SupperClaimRow>();

      const toPush = read ? queue.filter((row) => row.push_on && !row.was_pushed) : [];
      if (toPush.length > 0) {
        // Before the push, so a firing cut off during it leaves "may have reached them".
        const marked = await update(org.id, supper, { pushed_at: deps.now.toISOString() }, toPush.map((row) => row.profile_id), fail);
        if (!marked) {
          for (const row of toPush) held.add(row);
        } else {
          const text = supperReminderPush(formatReminderDate(supper.startIso, org.timezone), read!.details.hostNames);
          const notices = toPush.map((row) => supperPushNotice(row.profile_id, supper.groupId, text));
          let outcomes: PushOutcome[];
          try {
            outcomes = await deps.pusher.pushEach(org.id, null, notices);
          } catch (err) {
            // Thrown before anything was sent: the phones could not be read.
            fail(`push failed: ${err instanceof Error ? err.message : String(err)}`);
            outcomes = toPush.map(() => "refused");
          }
          const clear: string[] = [];
          toPush.forEach((row, i) => {
            if (outcomes[i] === "reached") {
              reached.add(row);
              sentIds.push(row.profile_id);
              pushedNotices.set(notices[i], { org, supper, row, reminder: reminderOf(row) });
            } else if (outcomes[i] !== "unknown") {
              if (outcomes[i] === "refused" || outcomes[i] === "unsent") refused.add(row);
              clear.push(row.profile_id);
            }
          });
          await update(org.id, supper, { pushed_at: null }, clear, fail);
        }
      }

      let sendFailed = false;
      for (const row of read ? queue : []) {
        if (reached.has(row)) continue;
        if (held.has(row)) {
          releasedIds.push(row.profile_id);
          continue;
        }
        if (!row.email_on) {
          // A refused push can be tried again. Nothing else can reach them,
          // which is their choice of switches.
          if (refused.has(row)) releasedIds.push(row.profile_id);
          else sentIds.push(row.profile_id);
          continue;
        }
        if (!rateLimited && !budgetExhausted && outOfTime()) budgetExhausted = true;
        if (budgetExhausted || rateLimited) {
          releasedIds.push(row.profile_id);
          continue;
        }
        let outcome: SendOutcome;
        try {
          outcome = await send(reminderOf(row));
        } catch (err) {
          outcome = "retry";
          if (!sendFailed) {
            sendFailed = true;
            fail(`send failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        if (outcome === "sent") {
          sent++;
          sentIds.push(row.profile_id);
        } else {
          if (outcome === "rate_limited" || outcome === "quota") rateLimited = true;
          else sendFailures++;
          releasedIds.push(row.profile_id);
        }
      }

      // A settle that fails leaves the row claimed; a later firing claims it
      // again once it is stale. pushed_at keeps it from being pushed again,
      // and the idempotency key keeps Resend from sending it twice.
      await update(org.id, supper, { sent_at: deps.now.toISOString() }, sentIds, fail);
      await update(org.id, supper, { claimed_at: null }, releasedIds, fail);
    }

    return { sent, sendFailures, itemFailures };
  });

  const summary = summarize(results);

  // Expo's receipts can say that a push it took reached no phone after all.
  // Those people get the email they would have had, or another try later.
  for (const { notice, outcome } of await deps.pusher.finish()) {
    const pushed = pushedNotices.get(notice);
    if (!pushed) continue;
    const { org, supper, row, reminder } = pushed;
    const fail = (error: string) => summary.failedItems.push({ org: org.id, item: supper.supperId, error });
    if (row.email_on && !rateLimited && deps.elapsed() < deps.receiptBudgetMs) {
      let answer: SendOutcome;
      try {
        answer = await deps.sender(org)(reminder);
      } catch (err) {
        fail(`send failed: ${err instanceof Error ? err.message : String(err)}`);
        answer = "retry";
      }
      if (answer === "sent") {
        summary.emailsSent++;
        continue;
      }
      if (answer === "rate_limited" || answer === "quota") rateLimited = true;
      else summary.emailsFailed++;
    } else if (outcome !== "refused" && !row.email_on) {
      continue;
    }
    await update(
      org.id, supper,
      { sent_at: null, claimed_at: null, ...(outcome === "unknown" ? {} : { pushed_at: null }) },
      [row.profile_id], fail,
    );
  }

  return { ...summary, due, budgetExhausted, rateLimited };
}
