// The notices that tell a host about answers to their event: each answer, sent
// by send-announcement-pushes, and one summary a day of all their events, sent
// by send-event-reminders. The database queues each changed answer for each
// host when it changes (event_answer_tells); a firing claims what is due, works
// out what it comes to, and sends that.
//
// Push first: a host a push reaches on any phone gets no email. A notice is
// stamped pushed before its push goes, so one whose result is unknown is never
// pushed again and goes by email, if the host wants email. A notice's email is
// queued in the same transaction that marks it told, so a retry adds no second.
//
// Runs on the service key, so every call here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types.

import { QUEUED_EMAIL_EXPIRY_MS } from "./email-queue.ts";
import {
  answerLine,
  answerName,
  type AnswerPerson,
  type AnswerState,
  answerSubject,
  type AnswerTotals,
  headCountLine,
  SUMMARY_TITLE,
  summaryCounts,
  summaryOthers,
  summaryRow,
  totalsLine,
} from "./event-answer-text.ts";
import { cycleStart } from "./event-reminder-due.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice, PushOutcome, UndeliveredPush } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";

/** Hosts claimed at a time, so a firing that is cut off holds few of them. */
export const HOST_PAGE = 20;

type QueryError = { message: string } | null;

/** One changed answer, as event_answer_claim() hands it over. */
export interface ClaimedTell {
  change: number;
  /** The event, on the series for any of its dates. */
  event: string;
  /** Null for a save for every date. */
  date: string | null;
  person: string;
  save: string;
  /** The host's own doing: not told, only what they know already. */
  known: boolean;
  notice: string | null;
  /** An earlier firing may have pushed it. */
  pushed: boolean;
  changes: Record<string, [was: AnswerState, became: AnswerState]>;
}

export interface ClaimedDate {
  event: string;
  date: string;
  /** The date's own row, when it was edited on its own. */
  edited: string | null;
  title: string;
  starts_at: string;
  ends_at: string;
}

export interface ClaimedEvent {
  id: string;
  group: string;
  title: string;
  repeats: boolean;
  /** The next date still to come; read only for a save for every date. */
  next: ClaimedDate | null;
}

/** One host with something due: a row of event_answer_claim(). */
export interface ClaimedHost {
  host_id: string;
  email: string | null;
  can_push: boolean;
  can_email: boolean;
  tells: ClaimedTell[];
  people: Array<AnswerPerson & { id: string; hidden: boolean }>;
  events: ClaimedEvent[];
  dates: ClaimedDate[];
}

/** The slice of the Supabase client this module needs. */
export interface AnswerNoticesClient {
  rpc(fn: string, args: { _org_id: string } & Record<string, unknown>): PromiseLike<{ data: unknown; error: QueryError }>;
}

/** What one person's changes come to for a host. */
export interface NetAnswer {
  event: string;
  person: string;
  /** Null for every date. */
  date: string | null;
  now: AnswerState;
  /** What the host knew before; null when that was no answer, or not one thing. */
  was: AnswerState | null;
  /** The save that made it what it is now. */
  save: string;
  changes: number[];
}

/** On every date someone waiting is Going like the rest. */
const everyReading = (state: AnswerState): AnswerState => (state === "waiting" ? "yes" : state);

function netOfPerson(tells: ClaimedTell[]): NetAnswer[] {
  const { event, person } = tells[0];
  const days = new Map<string, { known: AnswerState; now: AnswerState; last: ClaimedTell }>();
  let lastEvery: ClaimedTell | null = null;
  for (const tell of tells) {
    const changes = Object.entries(tell.changes);
    // One with no date still to come says nothing about the dates that are.
    if (tell.date === null && changes.length > 0) lastEvery = tell;
    for (const [day, [was, became]] of changes) {
      const known = days.get(day)?.known ?? was;
      days.set(day, { known: tell.known ? became : known, now: became, last: tell });
    }
  }

  const net: NetAnswer[] = [];
  const folded = new Set<string>();
  if (lastEvery) {
    const became = Object.values(lastEvery.changes).map(([, state]) => everyReading(state));
    const now = (["yes", "no"] as const).find((state) => became.includes(state)) ?? "none";
    const changed: AnswerState[] = [];
    for (const [day, held] of days) {
      // A date answered on its own that reads differently keeps its own line,
      // whichever was saved first: clearing every date leaves such an answer.
      if (held.last.date !== null && everyReading(held.now) !== now) continue;
      folded.add(day);
      if (held.known !== held.now) changed.push(everyReading(held.known));
    }
    if (changed.length > 0) {
      const same = changed.every((state) => state === changed[0]) ? changed[0] : "none";
      net.push({
        event,
        person,
        date: null,
        now,
        was: same === "none" || same === now ? null : same,
        save: lastEvery.save,
        changes: tells.filter((t) => t.date === null || folded.has(t.date)).map((t) => t.change),
      });
    }
  }
  for (const [day, { known, now, last }] of days) {
    if (folded.has(day) || known === now) continue;
    net.push({
      event,
      person,
      date: day,
      now,
      was: known === "none" ? null : known,
      save: last.save,
      changes: tells.filter((t) => t.date === day).map((t) => t.change),
    });
  }
  return net;
}

/** What is left of a stopped notice's changes once the dates the person answered again since are taken out. */
function stillCurrent(stopped: readonly ClaimedTell[], all: readonly ClaimedTell[]): ClaimedTell[] {
  return stopped.flatMap((tell) => {
    const since = all.filter((t) =>
      t.change > tell.change && t.event === tell.event && t.person === tell.person && t.notice !== tell.notice
    );
    const changes = Object.fromEntries(Object.entries(tell.changes).filter(([day]) => !since.some((t) => day in t.changes)));
    return Object.keys(changes).length > 0 ? [{ ...tell, changes }] : [];
  });
}

/** What a host's changes come to; none for an answer back where it was, or one the host knows. */
export function netAnswers(tells: readonly ClaimedTell[]): NetAnswer[] {
  const byPerson = new Map<string, ClaimedTell[]>();
  for (const tell of [...tells].sort((a, b) => a.change - b.change)) {
    const key = `${tell.event} ${tell.person}`;
    byPerson.set(key, [...(byPerson.get(key) ?? []), tell]);
  }
  return [...byPerson.values()].flatMap(netOfPerson);
}

/** The emails, as finished Resend request bodies. */
export interface AnswerEmailBuilder {
  each(to: string, content: AnswerEmailContent): Record<string, unknown>;
  summary(to: string, content: SummaryEmailContent): Record<string, unknown>;
}

export interface AnswerEmailContent {
  subject: string;
  line: string;
  eventUrl: string;
}

export interface SummaryEmailContent {
  subject: string;
  events: Array<{
    dates: Array<{ heading: string; rows: string[]; totals: string | null; headCounts: string | null }>;
    eventUrl: string;
  }>;
}

/** One notice for one host, ready to go. */
interface Notice {
  id: string;
  hostId: string;
  changes: number[];
  /** The event and person of each answer it tells, as answerKey() writes them. */
  answers: string[];
  push: PushNotice | null;
  /** Null when the host can't get an email. */
  email: { payload: Record<string, unknown>; expiresAt: Date } | null;
}

const answerKey = (of: { event: string; person: string }) => `${of.event} ${of.person}`;

/**
 * Ties each change no notice names to a notice about the same person and event:
 * it is what the host was told before, so it must stay with the notice until
 * that goes. One that may have been pushed is left out, so it can't be handed
 * back and pushed again. Returns the changes no notice has a use for.
 */
function tie(notices: readonly Notice[], tells: readonly ClaimedTell[]): number[] {
  const told = new Set(notices.flatMap((n) => n.changes));
  return tells.filter((t) => !told.has(t.change)).flatMap((tell) => {
    const notice = tell.pushed ? undefined : notices.find((n) => n.answers.includes(answerKey(tell)));
    notice?.changes.push(tell.change);
    return notice ? [] : [tell.change];
  });
}

interface Target {
  path: string;
  data: PushNotice["data"];
}

/** The page of one date, for a push and for an email's button alike. Its kind is one installed apps already open. */
function targetOf(event: ClaimedEvent, date: ClaimedDate): Target {
  const eventId = date.edited ?? event.id;
  const occurrence = event.repeats && !date.edited ? new Date(date.starts_at).toISOString() : null;
  return {
    path: `/g/${event.group}/calendar/${eventId}${occurrence ? `?occurrence=${encodeURIComponent(occurrence)}` : ""}`,
    data: { kind: "event_reminder", groupId: event.group, eventId, ...(occurrence ? { occurrence } : {}) },
  };
}

interface Context {
  org: Org;
  siteUrl: string;
  now: Date;
  build: AnswerEmailBuilder;
}

/** Looks up what a claim's rows speak of. */
function lookup(host: ClaimedHost) {
  const events = new Map(host.events.map((e) => [e.id, e]));
  const dates = new Map(host.dates.map((d) => [`${d.event} ${d.date}`, d]));
  return {
    event: (id: string) => events.get(id),
    /** The date an answer opens: its own, or the next one for every date. */
    date: (answer: NetAnswer) =>
      answer.date === null ? events.get(answer.event)?.next ?? undefined : dates.get(`${answer.event} ${answer.date}`),
    /** Who the answers are about, in the order the claim lists people. */
    people: (answers: readonly NetAnswer[]) => {
      const ids = new Set(answers.map((a) => a.person));
      return host.people.filter((p) => ids.has(p.id));
    },
    hidden: new Set(host.people.filter((p) => p.hidden).map((p) => p.id)),
  };
}

/** The notices for a host who wants each answer: one for each save, date and answer, and one for each hidden person. */
export function eachNotices(host: ClaimedHost, net: readonly NetAnswer[], ctx: Context, canPush = host.can_push): Notice[] {
  const find = lookup(host);
  const groups = new Map<string, NetAnswer[]>();
  for (const answer of net) {
    const key = [answer.event, answer.save, answer.date, answer.now, find.hidden.has(answer.person) ? answer.person : ""].join(" ");
    groups.set(key, [...(groups.get(key) ?? []), answer]);
  }
  return [...groups.values()].flatMap((answers): Notice[] => {
    const [{ date: day, now }] = answers;
    const event = find.event(answers[0].event);
    const date = find.date(answers[0]);
    if (!event || !date) return [];
    const title = day === null ? event.title : date.title;
    const names = find.people(answers).map(answerName);
    const line = answerLine(names, now, day === null ? null : formatReminderDate(date.starts_at, ctx.org.timezone));
    const target = targetOf(event, date);
    const latest = ctx.now.getTime() + QUEUED_EMAIL_EXPIRY_MS;
    return [{
      id: crypto.randomUUID(),
      hostId: host.host_id,
      changes: answers.flatMap((a) => a.changes),
      answers: answers.map(answerKey),
      push: canPush ? { profileId: host.host_id, title, body: line, data: target.data } : null,
      email: host.can_email && host.email
        ? {
          payload: ctx.build.each(host.email, {
            subject: answerSubject(title, names.length),
            line,
            eventUrl: `${ctx.siteUrl}${target.path}`,
          }),
          expiresAt: new Date(day === null ? latest : Math.min(Date.parse(date.ends_at), latest)),
        }
        : null,
    }];
  });
}

type ReadTotals = (eventId: string, date: string) => Promise<AnswerTotals>;

/** The one summary for a host, across all their events; null when there is nothing to tell. */
export async function summaryNotice(
  host: ClaimedHost,
  net: readonly NetAnswer[],
  ctx: Context,
  readTotals: ReadTotals,
  canPush = host.can_push,
): Promise<Notice | null> {
  const find = lookup(host);
  const events = [...new Set(net.map((a) => a.event))].flatMap((id) => {
    const event = find.event(id);
    const answers = net.filter((a) => a.event === id && find.date(a));
    if (!event || answers.length === 0) return [];
    const dated = answers.filter((a) => a.date !== null);
    const sorted = [...(dated.length > 0 ? dated : answers)]
      .sort((a, b) => Date.parse(find.date(a)!.starts_at) - Date.parse(find.date(b)!.starts_at));
    const opens = find.date(sorted[0])!;
    return [{ event, answers, opens, title: dated.length > 0 ? opens.title : event.title }];
  }).sort((a, b) => Date.parse(a.opens.starts_at) - Date.parse(b.opens.starts_at));
  if (events.length === 0) return null;

  const [first] = events;
  const target = targetOf(first.event, first.opens);
  const one = events.length === 1;

  let email: Notice["email"] = null;
  if (host.can_email && host.email) {
    const label = (date: ClaimedDate) => formatReminderDate(date.starts_at, ctx.org.timezone);
    const sections: SummaryEmailContent["events"] = [];
    for (const { event, answers, opens } of events) {
      const starts = (a: NetAnswer) => Date.parse(find.date(a)!.starts_at);
      const days = [...new Set(
        [...answers].sort((a, b) => starts(a) - starts(b) || Number(a.date === null) - Number(b.date === null)).map((a) => a.date),
      )];
      const dates: SummaryEmailContent["events"][number]["dates"] = [];
      for (const day of days) {
        const here = answers.filter((a) => a.date === day);
        const date = find.date(here[0])!;
        const totals = await readTotals(event.id, date.date);
        const answerOf = new Map(here.map((a) => [a.person, a]));
        dates.push({
          heading: day === null ? `${event.title}, every date` : `${date.title}, ${label(date)}`,
          rows: find.people(here).map((p) => {
            const { now, was } = answerOf.get(p.id)!;
            return summaryRow(answerName(p), now, was);
          }),
          totals: totalsLine(totals, day === null ? label(date) : null),
          headCounts: headCountLine(totals),
        });
      }
      sections.push({ dates, eventUrl: `${ctx.siteUrl}${targetOf(event, opens).path}` });
    }
    email = {
      payload: ctx.build.summary(host.email, {
        subject: one ? answerSubject(first.title, 2) : SUMMARY_TITLE,
        events: sections,
      }),
      expiresAt: new Date(ctx.now.getTime() + QUEUED_EMAIL_EXPIRY_MS),
    };
  }

  return {
    id: crypto.randomUUID(),
    hostId: host.host_id,
    changes: net.flatMap((a) => a.changes),
    answers: net.map(answerKey),
    push: canPush
      ? {
        profileId: host.host_id,
        title: one ? first.title : SUMMARY_TITLE,
        body: one ? summaryCounts(first.answers.map((a) => a.now)) : summaryOthers(first.title, events.length - 1),
        data: target.data,
      }
      : null,
    email,
  };
}

export interface AnswerNoticesSummary {
  orgs: number;
  /** Notices told in this firing, by push or by an email queued. */
  notices: number;
  emailsQueued: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

export interface AnswerNoticesDeps {
  now: Date;
  pusher: Pick<ExpoPusher, "pushEach">;
  remainingMs: () => number;
  siteUrl: string;
  email: (org: Org) => AnswerEmailBuilder;
}

/** What a run told, and what to do about a push whose receipt says it reached nobody. */
export interface AnswerNoticesRun {
  summary: AnswerNoticesSummary;
  /** Queues the email for each of these notices whose host can get one. */
  settleLate(undelivered: readonly UndeliveredPush[]): Promise<void>;
}

interface RunMode {
  mode: "each" | "daily";
  /** Only what changed before this; null for all of it. */
  before: Date | null;
  notices(host: ClaimedHost, ctx: Context, call: Call): Promise<Notice[]>;
}

type Call = <T>(fn: string, args: Record<string, unknown>) => Promise<T>;

async function run(
  supabase: AnswerNoticesClient,
  orgs: Org[],
  deps: AnswerNoticesDeps,
  { mode, before, notices: noticesFor }: RunMode,
): Promise<AnswerNoticesRun> {
  let emailsQueued = 0;
  const pushed = new Map<PushNotice, { org: Org; notice: Notice }>();

  const callFor = (org: Org): Call => async <T>(fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, { ...args, _org_id: org.id });
    if (error) logError("event answer notices call failed", error, { step: fn, ids: { org: org.id } });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  /** Marks a notice told, queueing its email when it goes by one. */
  async function settle(call: Call, notice: Notice, byEmail: boolean): Promise<void> {
    const email = byEmail && notice.email && notice.email.expiresAt.getTime() > Date.now() ? notice.email : null;
    const held = await call<boolean>("event_answer_settle", {
      _notice_id: notice.id,
      ...(email ? { _payload: email.payload, _expires_at: email.expiresAt.toISOString() } : {}),
    });
    if (held && email) emailsQueued++;
  }

  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const call = callFor(org);
    const ctx: Context = { org, siteUrl: deps.siteUrl, now: deps.now, build: deps.email(org) };
    const itemFailures: ItemFailure[] = [];
    const fail = (item: string, err: unknown) =>
      itemFailures.push({ item, error: err instanceof Error ? err.message : String(err) });
    let sent = 0;
    if (deps.remainingMs() <= 0) return { sent, sendFailures: 0 };
    if (mode === "daily") await call("event_answer_email_take_back", { _before: before!.toISOString() });

    // Handed back in this firing: claimed again at once, they would only come to the same.
    const handedBack: string[] = [];
    for (;;) {
      // What a firing claims and does not finish is claimed again once stale.
      if (deps.remainingMs() <= 0) break;
      const hosts = await call<ClaimedHost[] | null>("event_answer_claim", {
        _mode: mode,
        _before: before?.toISOString() ?? null,
        _limit: HOST_PAGE,
        _skip_hosts: handedBack,
      }) ?? [];
      // A page with fewer hosts than asked for is not the last one.
      if (hosts.length === 0) break;

      const ready: Notice[] = [];
      for (const host of hosts) {
        try {
          const notices = await noticesFor(host, ctx, call);
          // An answer back where it was, one the host knows, or one with no date left to open.
          const nothing = tie(notices, host.tells);
          if (nothing.length > 0) await call("event_answer_drop", { _host_id: host.host_id, _change_ids: nothing });
          for (const notice of notices) {
            const whole = await call<boolean>("event_answer_stamp", {
              _host_id: notice.hostId,
              _notice_id: notice.id,
              _change_ids: notice.changes,
              _is_push: notice.push !== null,
            });
            // Part of it was dropped since the claim, by a new choice for example.
            if (whole) ready.push(notice);
            else {
              handedBack.push(notice.hostId);
              await call("event_answer_release", { _notice_id: notice.id });
            }
          }
        } catch (err) {
          fail(host.host_id, err);
        }
      }

      const toPush = ready.filter((n) => n.push);
      let outcomes: PushOutcome[] = [];
      if (toPush.length > 0) {
        try {
          outcomes = await deps.pusher.pushEach(org.id, null, toPush.map((n) => n.push!));
        } catch (err) {
          // Thrown before anything was sent: the phones could not be read.
          fail(toPush[0].hostId, err);
          outcomes = toPush.map(() => "unsent");
        }
      }
      const outcomeOf = new Map(toPush.map((n, i) => [n, outcomes[i]]));
      for (const notice of ready) {
        const outcome = outcomeOf.get(notice);
        try {
          if (outcome === "unsent") {
            handedBack.push(notice.hostId);
            await call("event_answer_release", { _notice_id: notice.id });
            continue;
          }
          if (outcome === "reached") pushed.set(notice.push!, { org, notice });
          await settle(call, notice, outcome !== "reached");
          sent++;
        } catch (err) {
          fail(notice.hostId, err);
        }
      }
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const totals = summarize(results);
  const summary: AnswerNoticesSummary = {
    orgs: totals.orgs,
    notices: totals.emailsSent,
    emailsQueued,
    failed: totals.failed,
    failedItems: totals.failedItems,
  };
  return {
    summary,
    async settleLate(undelivered) {
      for (const { notice: push } of undelivered) {
        const late = pushed.get(push);
        if (!late?.notice.email) continue;
        try {
          await settle(callFor(late.org), late.notice, true);
        } catch (err) {
          summary.failedItems.push({
            org: late.org.id,
            item: late.notice.hostId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      summary.emailsQueued = emailsQueued;
    },
  };
}

/**
 * Reads the receipts of every push of the firing and queues the email for each
 * host none of theirs reached. Both jobs take their summary from here, so
 * neither can leave it out.
 */
export async function finishAnswerNotices(
  run: AnswerNoticesRun,
  pusher: Pick<ExpoPusher, "finish">,
): Promise<AnswerNoticesSummary> {
  await run.settleLate(await pusher.finish());
  return run.summary;
}

/** Tells hosts who chose Each answer. */
export function runEachAnswerNotices(
  supabase: AnswerNoticesClient,
  orgs: Org[],
  deps: AnswerNoticesDeps,
): Promise<AnswerNoticesRun> {
  return run(supabase, orgs, deps, {
    mode: "each",
    before: null,
    notices: (host, ctx) => {
      const notices = eachNotices(host, netAnswers(host.tells.filter((t) => !t.pushed)), ctx);
      // An earlier firing stopped with these under way: each may have been
      // pushed, so what it said goes by email or not at all. An answer given
      // again since is told by the newer one alone.
      for (const id of new Set(host.tells.filter((t) => t.pushed).map((t) => t.notice))) {
        const stopped = netAnswers(stillCurrent(host.tells.filter((t) => t.pushed && t.notice === id), host.tells));
        notices.push(...eachNotices(host, stopped, ctx, false));
      }
      return Promise.resolve(notices);
    },
  });
}

/** Tells hosts who chose Once a day, about what changed before the day's first firing, so a later one can't send a second. */
export function runDailyAnswerNotices(
  supabase: AnswerNoticesClient,
  orgs: Org[],
  deps: AnswerNoticesDeps,
): Promise<AnswerNoticesRun> {
  return run(supabase, orgs, deps, {
    mode: "daily",
    before: cycleStart(deps.now),
    notices: async (host, ctx, call) => {
      // With email the whole of it goes that way, once. Without, what may have
      // been pushed counts as told and the rest goes on as usual.
      const byEmail = host.can_email && host.tells.some((t) => t.pushed);
      const net = netAnswers(byEmail ? host.tells : host.tells.filter((t) => !t.pushed));
      const readTotals: ReadTotals = async (eventId, date) => {
        const [totals] = await call<AnswerTotals[]>("event_answer_totals", { _event_id: eventId, _date: date });
        if (!totals) throw new Error("event_answer_totals returned no row");
        return totals;
      };
      const notice = await summaryNotice(host, net, ctx, readTotals, host.can_push && !byEmail);
      return notice ? [notice] : [];
    },
  });
}
