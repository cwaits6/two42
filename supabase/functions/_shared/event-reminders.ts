// The event notice run: event reminders, requests to answer, and what a
// household is told about someone without an account. Each firing reads a
// church's events, works out which dates are due in this cycle (see
// event-reminder-due.ts), and claims each date's people a page at a time
// through event_notice_claim(), which checks every one of them again.
//
// Push first: a person a push reaches on any phone gets no email. Everyone
// else gets the email when that message's Email choice is on. pushed_at is
// written before a push goes out, so one whose result is unknown is never
// pushed again. A firing that fails or runs out of time leaves the rest to
// the next firing of the cycle.
//
// A host can cancel a date while its messages go out, so the date is checked
// again before each email and before each page's push. What a cancel stopped is
// released: after a restore, a later firing of the same cycle still sends it.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js
// import so it can be unit tested offline against the structural types.

import { chunk } from "./chunk.ts";
import { type EventDateOnClient, eventDateIsOn } from "./event-date-on.ts";
import { noticePushBody, type SilentPerson } from "./event-notice-text.ts";
import {
  cycleStart,
  type DueDate,
  dueDates,
  LONGEST_DAYS_BEFORE,
  type ReminderEventRow,
} from "./event-reminder-due.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice, PushOutcome } from "./expo-push.ts";
import {
  forEachOrg,
  type ItemFailure,
  type Org,
  type OrgRunCounts,
  summarize,
} from "./orgs.ts";
import type { SendOutcome } from "./serving-hourly.ts";
import { logError } from "./log.ts";

type QueryError = { message: string } | null;

/** Whether a job body names the mode this job runs. Anything else must send nothing. */
export function runsDatesMode(rawBody: string): boolean {
  try {
    const body: unknown = JSON.parse(rawBody);
    return typeof body === "object" && body !== null && (body as { mode?: unknown }).mode === "dates";
  } catch {
    return false;
  }
}

/**
 * reminder: to someone coming. request: to someone with no answer. household:
 * to someone told only about a person without an account.
 */
export type EventMessage = "reminder" | "request" | "household";

/** One person event_notice_claim() handed this firing. */
export interface NoticeClaimRow {
  profile_id: string;
  message: EventMessage;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  /** People of their household without an account who have not answered. */
  about: SilentPerson[];
  /** An earlier firing may have pushed to them. */
  was_pushed: boolean;
  push_reminders: boolean;
  email_reminders: boolean;
  push_requests: boolean;
  email_requests: boolean;
}

interface EventsChain extends PromiseLike<{ data: ReminderEventRow[] | null; error: QueryError }> {
  eq(column: string, value: unknown): EventsChain;
  is(column: string, value: null): EventsChain;
  not(column: string, operator: string, value: unknown): EventsChain;
  gt(column: string, value: string): EventsChain;
  gte(column: string, value: string): EventsChain;
  lte(column: string, value: string): EventsChain;
  in(column: string, values: readonly string[]): EventsChain;
  order(column: string): EventsChain;
  range(from: number, to: number): EventsChain;
}

interface SettingsChain extends PromiseLike<{ data: Array<{ group_id: string }> | null; error: QueryError }> {
  eq(column: string, value: unknown): SettingsChain;
}

interface SettleChain {
  eq(column: string, value: unknown): SettleChain;
  in(column: string, values: readonly unknown[]): SettleChain;
  is(column: string, value: null): SettleChain;
  select(columns: string): PromiseLike<{ data: Array<{ profile_id: string }> | null; error: QueryError }>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface EventRemindersClient extends EventDateOnClient {
  from(table: "events"): { select(columns: string): EventsChain };
  from(table: "group_settings"): { select(columns: string): SettingsChain };
  from(table: "event_reminder_sends"): { update(values: Record<string, unknown>): SettleChain };
  rpc(
    fn: "event_notice_claim",
    args: {
      _org_id: string;
      _event_id: string;
      _occurrence_date: string;
      _edited_id: string | null;
      _remind: boolean;
      _ask: boolean;
      _after: string | null;
      _limit: number;
    },
  ): PromiseLike<{ data: NoticeClaimRow[] | null; error: QueryError }>;
  rpc(...args: Parameters<EventDateOnClient["rpc"]>): ReturnType<EventDateOnClient["rpc"]>;
}

export interface EventNotice {
  orgId: string;
  date: DueDate;
  message: EventMessage;
  profileId: string;
  email: string;
  firstName: string | null;
  preferredName: string | null;
  about: SilentPerson[];
}

/**
 * The phone notification for one message. A date edited on its own opens its
 * own row; any other date opens the event the record is kept under, on that
 * date when the event repeats. The kind is one installed apps already open.
 */
export function eventPushNotice(
  notice: Pick<EventNotice, "date" | "message" | "profileId" | "about">,
  timeZone: string,
): PushNotice {
  const { date, message, about } = notice;
  return {
    profileId: notice.profileId,
    title: date.title,
    body: noticePushBody({
      message,
      when: formatReminderDate(date.startIso, timeZone),
      place: date.location,
      replyBy: date.replyByIso ? formatReminderDate(date.replyByIso, timeZone) : null,
      about,
    }),
    data: {
      kind: "event_reminder",
      groupId: date.groupId,
      eventId: date.replyEventId ?? date.recordEventId,
      ...(date.occurrenceIso ? { occurrence: date.occurrenceIso } : {}),
    },
  };
}

export interface EventRemindersDeps {
  now: Date;
  /** Milliseconds since the firing started. */
  elapsed(): number;
  /** No new date or send is started once this much of the firing has gone. */
  budgetMs: number;
  /** The same for the emails that follow a push its receipt says nobody got. */
  receiptBudgetMs: number;
  /** Per church, the function that mails one message. */
  sender(org: Org): (notice: EventNotice) => Promise<SendOutcome>;
  pusher: Pick<ExpoPusher, "pushEach" | "finish">;
}

export interface EventRemindersSummary extends ReturnType<typeof summarize> {
  /** Event dates due in this cycle, whether or not anything was left to send. */
  due: number;
  budgetExhausted: boolean;
  /** Emails stopped for the rest of the firing; pushes went on. */
  rateLimited: boolean;
}

const EVENT_SELECT =
  "id, group_id, title, location, start_time, recurrence_frequency, recurrence_interval, recurrence_end_mode, recurrence_count, recurrence_until, series_id, series_occurrence_date, is_cancelled, date_cancelled_at, cancel_placeholder, reminder_days_before, is_rsvp_enabled, reply_by";

// The database API returns at most this many rows a request.
const PAGE = 1000;
/** People claimed at a time, so a firing that is cut off holds few of them. */
export const CLAIM_PAGE = 50;
const SETTLE_CHUNK = 100;
const SERIES_CHUNK = 100;
const DAY_MS = 86_400_000;

async function readEvents(
  supabase: EventRemindersClient,
  orgId: string,
  what: string,
  filter: (chain: EventsChain) => EventsChain,
): Promise<ReminderEventRow[]> {
  const rows: ReminderEventRow[] = [];
  for (let from = 0;; from += PAGE) {
    const { data, error } = await filter(
      supabase.from("events").select(EVENT_SELECT).eq("org_id", orgId),
    ).order("id").range(from, from + PAGE - 1);
    if (error) logError("events query failed", error, { ids: { org: orgId } });
    if (error) throw new Error(`events query (${what}) failed: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

/** Every row that can decide a date due in this cycle, each once. */
async function readRows(supabase: EventRemindersClient, orgId: string, now: Date): Promise<ReminderEventRow[]> {
  const cycle = cycleStart(now).getTime();
  const horizon = new Date(cycle + LONGEST_DAYS_BEFORE * DAY_MS).toISOString();
  const series = await readEvents(supabase, orgId, "series", (chain) =>
    chain.not("recurrence_frequency", "is", null).is("series_id", null).lte("start_time", horizon));
  // Single events, and dates edited on their own that start inside the horizon.
  const upcoming = await readEvents(supabase, orgId, "upcoming", (chain) =>
    chain.is("recurrence_frequency", null).gt("start_time", now.toISOString()).lte("start_time", horizon));
  // Dates edited or deleted on their own, by the day they stand in for: a
  // day either side, because the day is read in the church's zone.
  const ownDates = await readEvents(supabase, orgId, "edited dates", (chain) =>
    chain
      .not("series_id", "is", null)
      .gte("series_occurrence_date", new Date(cycle - DAY_MS).toISOString())
      .lte("series_occurrence_date", new Date(cycle + (LONGEST_DAYS_BEFORE + 1) * DAY_MS).toISOString()));
  // A reply-by date can fall inside the horizon months before its event does.
  const closing = await readEvents(supabase, orgId, "reply-by dates", (chain) =>
    chain.is("recurrence_frequency", null).gt("start_time", horizon)
      .gt("reply_by", now.toISOString()).lte("reply_by", horizon));
  const rows = new Map([...series, ...upcoming, ...ownDates, ...closing].map((row) => [row.id, row]));
  // A date moved earlier than its series' first date is inside the horizon
  // while the series row, which holds its choice, starts past it.
  const unreadSeries = new Set<string>();
  for (const row of rows.values()) {
    if (row.series_id && !rows.has(row.series_id)) unreadSeries.add(row.series_id);
  }
  for (const ids of chunk([...unreadSeries], SERIES_CHUNK)) {
    const found = await readEvents(supabase, orgId, "series of edited dates", (chain) => chain.in("id", ids));
    for (const row of found) rows.set(row.id, row);
  }
  return [...rows.values()];
}

/** One claimed person, and how far this firing has got with them. */
interface Person {
  row: NoticeClaimRow;
  /** What to try, in order: their own message, then the household alone. */
  messages: EventMessage[];
  /** No push may go out any more: one did, or may have, or there is no phone. */
  pushDone: boolean;
  /** Every phone was refused, so a later firing may try again. */
  refused: boolean;
}

const canPush = (row: NoticeClaimRow, message: EventMessage) =>
  message === "reminder" ? row.push_reminders : row.push_requests;
const canEmail = (row: NoticeClaimRow, message: EventMessage) =>
  Boolean(row.email?.trim()) && (message === "reminder" ? row.email_reminders : row.email_requests);

/** The messages whose switches let something go out. */
function messagesFor(row: NoticeClaimRow): EventMessage[] {
  const own: EventMessage[] = row.message === "reminder" && row.about.length > 0 ? ["reminder", "household"] : [row.message];
  return own.filter((message) => canPush(row, message) || canEmail(row, message));
}

/** A push Expo took, to come back to if its receipt says nobody got it. */
interface Pushed {
  org: Org;
  date: DueDate;
  row: NoticeClaimRow;
  message: EventMessage;
}

export async function runEventReminders(
  supabase: EventRemindersClient,
  orgs: Org[],
  deps: EventRemindersDeps,
): Promise<EventRemindersSummary> {
  let due = 0;
  let budgetExhausted = false;
  // Stops the emails alone: pushes go through Expo, which this says nothing about.
  let rateLimited = false;
  const outOfTime = () => deps.elapsed() >= deps.budgetMs;
  const pushedNotices = new Map<PushNotice, Pushed>();

  /** Updates these people's rows for a date, and answers with the ones still there. */
  async function update(
    orgId: string,
    date: DueDate,
    values: Record<string, unknown>,
    ids: string[],
    fail: (error: string) => void,
    onlyUnpushed = false,
  ): Promise<Set<string>> {
    const updated = new Set<string>();
    for (const part of chunk(ids, SETTLE_CHUNK)) {
      let query = supabase
        .from("event_reminder_sends")
        .update(values)
        .eq("org_id", orgId)
        .eq("event_id", date.recordEventId)
        .eq("occurrence_date", date.occurrenceDate)
        .eq("kind", date.remind ? "reminder" : "request")
        .in("profile_id", part);
      if (onlyUnpushed) query = query.is("pushed_at", null);
      const { data, error } = await query.select("profile_id");
      if (error) logError("event_reminder_sends update failed", error, { ids: { org: orgId, event: date.recordEventId } });
      if (error) fail(`event_reminder_sends update failed: ${error.message}`);
      else for (const row of data ?? []) updated.add(row.profile_id);
    }
    return updated;
  }

  /** Whether the date is still on. A check that fails counts as off, so nothing goes unchecked. */
  async function isOn(orgId: string, date: DueDate, fail: (error: string) => void): Promise<boolean> {
    try {
      return await eventDateIsOn(supabase, orgId, date.recordEventId, date.occurrenceDate);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  /** Mails one message; a sender that throws fails this one only. */
  async function mail(
    send: (notice: EventNotice) => Promise<SendOutcome>,
    orgId: string,
    date: DueDate,
    row: NoticeClaimRow,
    message: EventMessage,
    fail: (error: string) => void,
  ): Promise<SendOutcome> {
    try {
      return await send({
        orgId,
        date,
        message,
        profileId: row.profile_id,
        email: row.email!,
        firstName: row.first_name,
        preferredName: row.preferred_name,
        about: row.about,
      });
    } catch (err) {
      fail(`send failed: ${err instanceof Error ? err.message : String(err)}`);
      return "retry";
    }
  }

  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const none = { sent: 0, sendFailures: 0 };
    if (budgetExhausted) return none;

    const rows = await readRows(supabase, org.id, deps.now);
    const { data: off, error } = await supabase
      .from("group_settings")
      .select("group_id")
      .eq("org_id", org.id)
      .eq("event_reminders_enabled", false);
    if (error) logError("group_settings query failed", error, { ids: { org: org.id } });
    if (error) throw new Error(`group_settings query failed: ${error.message}`);
    const dates = dueDates({
      rows,
      groupsOff: new Set((off ?? []).map((row) => row.group_id)),
      zone: org.timezone,
      now: deps.now,
    });
    due += dates.length;

    let sent = 0;
    let sendFailures = 0;
    const itemFailures: ItemFailure[] = [];
    const send = deps.sender(org);

    /** Handles one page of people, and settles or releases each of them. False when the date turned out to be off. */
    async function handle(date: DueDate, page: NoticeClaimRow[], fail: (error: string) => void): Promise<boolean> {
      let dateOn = true;
      const stillOn = async () => dateOn && (dateOn = await isOn(org.id, date, fail));
      const settled: string[] = [];
      const released: string[] = [];
      let open: Person[] = page.map((row) => ({
        row,
        messages: messagesFor(row),
        pushDone: row.was_pushed,
        refused: false,
      }));

      while (open.length > 0) {
        if (outOfTime()) budgetExhausted = true;
        if (budgetExhausted) {
          released.push(...open.map((p) => p.row.profile_id));
          break;
        }

        const toPush = open.filter((p) => p.messages.length > 0 && !p.pushDone && canPush(p.row, p.messages[0]));
        const gone = new Set<Person>();
        const reached = new Set<Person>();
        if (toPush.length > 0) {
          const clear: string[] = [];
          for (const toggle of ["event_reminders", null] as const) {
            const wanted = toPush.filter((p) => (p.messages[0] === "reminder") === (toggle !== null));
            if (wanted.length === 0) continue;
            // Before the mark: one left behind by a failed clean-up would pass for a push that went.
            if (!(await stillOn())) {
              for (const person of wanted) {
                gone.add(person);
                released.push(person.row.profile_id);
              }
              continue;
            }
            let unmarked = false;
            const marked = await update(
              org.id, date, { pushed_at: deps.now.toISOString() }, wanted.map((p) => p.row.profile_id),
              (message) => {
                unmarked = true;
                fail(message);
              },
              true,
            );
            const people: Person[] = [];
            for (const person of wanted) {
              if (marked.has(person.row.profile_id)) {
                people.push(person);
                continue;
              }
              // Gone with their event or account, unless the write itself failed.
              gone.add(person);
              if (unmarked) released.push(person.row.profile_id);
            }
            if (people.length === 0) continue;
            const notices = people.map((p) =>
              eventPushNotice({ date, message: p.messages[0], profileId: p.row.profile_id, about: p.row.about }, org.timezone));
            let outcomes: PushOutcome[];
            try {
              outcomes = await deps.pusher.pushEach(org.id, toggle, notices);
            } catch (err) {
              // Thrown before anything was sent: the phones could not be read.
              fail(`push failed: ${err instanceof Error ? err.message : String(err)}`);
              outcomes = people.map(() => "refused");
            }
            people.forEach((person, i) => {
              person.pushDone = true;
              if (outcomes[i] === "reached") {
                reached.add(person);
                settled.push(person.row.profile_id);
                pushedNotices.set(notices[i], { org, date, row: person.row, message: person.messages[0] });
              } else if (outcomes[i] !== "unknown") {
                person.refused = outcomes[i] === "refused" || outcomes[i] === "unsent";
                clear.push(person.row.profile_id);
              }
            });
          }
          await update(org.id, date, { pushed_at: null }, clear, fail);
        }

        const next: Person[] = [];
        for (const person of open) {
          if (gone.has(person) || reached.has(person)) continue;
          const { row, messages } = person;
          const id = row.profile_id;
          if (messages.length > 0 && canEmail(row, messages[0])) {
            if (outOfTime()) budgetExhausted = true;
            if (budgetExhausted || rateLimited || !(await stillOn())) {
              released.push(id);
              continue;
            }
            const outcome = await mail(send, org.id, date, row, messages[0], fail);
            if (outcome === "sent") {
              sent++;
              settled.push(id);
            } else {
              if (outcome === "rate_limited" || outcome === "quota") rateLimited = true;
              else sendFailures++;
              released.push(id);
            }
          } else if (messages.length > 1) {
            next.push({ ...person, messages: messages.slice(1) });
          } else if (person.refused) {
            released.push(id);
          } else {
            // Nothing can reach them, which is their choice of switches.
            settled.push(id);
          }
        }
        open = next;
      }

      // A settle that fails leaves the row claimed. A later firing takes it
      // once it is stale: pushed_at keeps it from being pushed again, and the
      // idempotency key keeps Resend from sending it twice.
      await update(org.id, date, { sent_at: deps.now.toISOString() }, settled, fail);
      await update(org.id, date, { claimed_at: null }, released, fail);
      return dateOn;
    }

    for (const date of dates) {
      const reported = new Set<string>();
      // Once per event and error, however many people it held up.
      const fail = (message: string) => {
        if (reported.has(message)) return;
        reported.add(message);
        itemFailures.push({ item: date.recordEventId, error: message });
      };
      let after: string | null = null;
      for (;;) {
        if (outOfTime()) budgetExhausted = true;
        if (budgetExhausted) break;
        const claimed: { data: NoticeClaimRow[] | null; error: QueryError } =
          await supabase.rpc("event_notice_claim", {
            _org_id: org.id,
            _event_id: date.recordEventId,
            _occurrence_date: date.occurrenceDate,
            _edited_id: date.replyEventId,
            _remind: date.remind,
            _ask: date.ask,
            _after: after,
            _limit: CLAIM_PAGE,
          });
        const claimError = claimed.error;
        if (claimError) {
          logError("event_notice_claim failed", claimError, { ids: { org: org.id, event: date.recordEventId } });
          fail(`event_notice_claim failed: ${claimError.message}`);
          break;
        }
        const page: NoticeClaimRow[] = claimed.data ?? [];
        if (page.length > 0 && !(await handle(date, page, fail))) break;
        if (page.length < CLAIM_PAGE) break;
        after = page[page.length - 1].profile_id;
      }
      if (budgetExhausted) break;
    }

    return { sent, sendFailures, itemFailures };
  });

  const summary = summarize(results);

  // Expo's receipts can say that a push it took reached no phone after all.
  // Those people get the email they would have had, or another try later.
  for (const { notice, outcome } of await deps.pusher.finish()) {
    const pushed = pushedNotices.get(notice);
    if (!pushed) continue;
    const { org, date, row } = pushed;
    const fail = (error: string) => {
      summary.failedItems.push({ org: org.id, item: date.recordEventId, error });
    };
    const message = [pushed.message, ...(pushed.message === "reminder" && row.about.length > 0 ? ["household" as const] : [])]
      .find((m) => canEmail(row, m));
    if (message && !rateLimited && deps.elapsed() < deps.receiptBudgetMs && await isOn(org.id, date, fail)) {
      const answer = await mail(deps.sender(org), org.id, date, row, message, fail);
      if (answer === "sent") {
        summary.emailsSent++;
        continue;
      }
      if (answer === "rate_limited" || answer === "quota") rateLimited = true;
      else summary.emailsFailed++;
    } else if (outcome !== "refused" && !message) {
      continue;
    }
    await update(
      org.id, date,
      { sent_at: null, claimed_at: null, ...(outcome === "unknown" ? {} : { pushed_at: null }) },
      [row.profile_id], fail,
    );
  }

  return { ...summary, due, budgetExhausted, rateLimited };
}
