// The hourly serving reminder run. Each firing works out, from each church's
// clock alone, whether any of its teams could be due, reads the teams that
// are in one query, and claims the reminders still unsent through
// serving_reminder_claim() before anything is mailed. The sent record keeps
// it to one reminder per person per team per local day; a firing that fails
// or runs out of time leaves the rest to the next one, until the retry
// window closes for the day.
//
// Push first: a person a push reaches on any phone gets no email. Everyone
// else gets the email when their serving Email choice is on. pushed_at is
// written before a push goes out, so one whose result is unknown is never
// pushed again. Resend's rate limit and quota stop the emails of a firing;
// its pushes go on. The claim reads each person's choices as it hands them
// out, so a switch turned off before the send stops that channel.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js
// import so it can be unit tested offline against the structural types.

import { teamServiceDates, upcomingServiceDates } from "./serving-dates.ts";
import { localClock, orgCanBeDue, teamIsDue } from "./serving-due.ts";
import {
  forEachOrg,
  OrgRunError,
  summarize,
  type ItemFailure,
  type Org,
  type OrgRunCounts,
} from "./orgs.ts";
import { logError } from "./log.ts";
import type { ExpoPusher, PushNotice, PushOutcome } from "./expo-push.ts";
import { servingPushNotice, servingReminderPushBody } from "./serving-push.ts";

type QueryError = { message: string } | null;

/** One enabled team, with its pass for the day when it has one. */
export interface DueRow {
  team_id: string;
  reminder_days: number[];
  send_hour: number | null;
  schedule: "rolling" | "set";
  window_weeks: number;
  date_from: string | null;
  date_to: string | null;
  teams: {
    name: string;
    group_id: string;
    serving_reminder_passes: Array<{
      send_date: string;
      serving_reminder_sends: Array<{ sent_at: string | null }>;
    }>;
  } | null;
}

/** One reminder serving_reminder_claim() handed this firing. */
export interface ClaimRow {
  team_id: string;
  profile_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  has_login: boolean;
  /** An address on file, and the serving Email choice on. */
  email_on: boolean;
  /** An account, and the serving Push choice on. */
  push_on: boolean;
  /** An earlier firing may have pushed to them. */
  was_pushed: boolean;
}

interface SettingsChain extends PromiseLike<{ data: DueRow[] | null; error: QueryError }> {
  eq(column: string, value: unknown): SettingsChain;
  contains(column: string, value: unknown): SettingsChain;
}

interface SettleChain extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): SettleChain;
  in(column: string, values: readonly unknown[]): SettleChain;
}

/** The narrow slice of the Supabase client this module needs. */
export interface HourlyClient {
  from(table: "serving_team_settings"): { select(columns: string): SettingsChain };
  from(table: "serving_reminder_sends"): {
    update(values: Record<string, unknown>): SettleChain;
    delete(): SettleChain;
  };
  rpc(
    fn: "serving_reminder_claim",
    args: { _org_id: string; _send_date: string; _service_date: string; _team_ids: string[] },
  ): PromiseLike<{ data: ClaimRow[] | null; error: QueryError }>;
}

export interface Recipient {
  orgId: string;
  teamId: string;
  teamName: string;
  groupId: string;
  profileId: string;
  email: string;
  firstName: string | null;
  preferredName: string | null;
  /** False for a member without an account. */
  hasLogin: boolean;
  /** The local date of the send, part of the record's key. */
  sendDate: string;
  serviceDate: string;
}

/**
 * sent: Resend accepted it, or had already accepted it under the same key.
 * retry: Resend refused it or it never left; its claim is released for a
 * later firing. rate_limited: Resend's rate limit outlasted the retries
 * sendThroughResend() gives it; this and every remaining claim are released
 * and the firing stops sending. quota: Resend's daily or monthly quota was
 * reached, which a reminder run treats as rate_limited.
 */
export type SendOutcome = "sent" | "retry" | "rate_limited" | "quota";

export interface HourlyDeps {
  now: Date;
  /** Milliseconds since the firing started. */
  elapsed(): number;
  /** No new team is started once this much of the firing has gone. */
  budgetMs: number;
  /** The emails that follow a push its receipt says nobody got stop once this much has gone. */
  receiptBudgetMs: number;
  /** Per church, the function that mails one reminder. */
  sender(org: Org): (recipient: Recipient) => Promise<SendOutcome>;
  pusher: Pick<ExpoPusher, "pushEach" | "finish">;
}

export interface HourlySummary extends ReturnType<typeof summarize> {
  /** Teams due at this firing with a reminder still to send. */
  due: number;
  budgetExhausted: boolean;
  /** Emails stopped for the rest of the firing; pushes went on. */
  rateLimited: boolean;
}

const DUE_SELECT =
  "team_id, reminder_days, send_hour, schedule, window_weeks, date_from, date_to, teams!inner(name, group_id, serving_reminder_passes(send_date, serving_reminder_sends(sent_at)))";

function passFinished(row: DueRow, sendDate: string): boolean {
  const pass = row.teams?.serving_reminder_passes.find((p) => p.send_date === sendDate);
  return !!pass && pass.serving_reminder_sends.every((s) => s.sent_at !== null);
}

/** A push Expo took, to come back to if its receipt says nobody got it. */
interface Pushed {
  org: Org;
  row: ClaimRow;
  recipient: Recipient;
}

export async function runHourly(
  supabase: HourlyClient,
  orgs: Org[],
  deps: HourlyDeps,
): Promise<HourlySummary> {
  let due = 0;
  let budgetExhausted = false;
  // Stops the emails alone: pushes go through Expo, which this says nothing about.
  let rateLimited = false;
  const outOfTime = () => deps.elapsed() >= deps.budgetMs;
  const pushedNotices = new Map<PushNotice, Pushed>();

  /** Updates these people's rows for one team and day; answers with the error, if any. */
  async function update(
    orgId: string,
    teamId: string,
    sendDate: string,
    values: Record<string, unknown>,
    ids: string[],
  ): Promise<string | null> {
    if (ids.length === 0) return null;
    const { error } = await supabase
      .from("serving_reminder_sends")
      .update(values)
      .eq("org_id", orgId)
      .eq("team_id", teamId)
      .eq("send_date", sendDate)
      .in("profile_id", ids);
    if (!error) return null;
    logError("serving_reminder_sends update failed", error, { ids: { org: orgId, team: teamId } });
    return `serving_reminder_sends update failed: ${error.message}`;
  }

  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const none = { sent: 0, sendFailures: 0 };
    if (budgetExhausted) return none;

    // Before any query: a church whose clock is outside the window costs
    // nothing, and a zone Intl rejects fails this church, not its emails.
    const clock = localClock(org.timezone, deps.now);
    if (!orgCanBeDue(clock)) return none;

    const { data: rows, error } = await supabase
      .from("serving_team_settings")
      .select(DUE_SELECT)
      .eq("org_id", org.id)
      .eq("enabled", true)
      .contains("reminder_days", [clock.weekday])
      .eq("teams.serving_reminder_passes.send_date", clock.date);
    if (error) logError("serving_team_settings query failed", error, { ids: { org: org.id } });
    if (error) throw new OrgRunError(`serving_team_settings query failed: ${error.message}`, none);

    // The service date is the next one on the schedule, and a team is due
    // for it only when it is one of the team's own dates: a set block that
    // has ended, or not begun, costs nothing beyond this read.
    const serviceDate = upcomingServiceDates(1, clock.date)[0];
    const pending = (rows ?? []).filter(
      (row) =>
        row.teams &&
        teamIsDue(row, clock) &&
        teamServiceDates(row, clock.date)[0] === serviceDate &&
        !passFinished(row, clock.date),
    );
    if (pending.length === 0) return none;
    due += pending.length;

    if (outOfTime()) {
      budgetExhausted = true;
      return none;
    }

    const { data: claimed, error: claimError } = await supabase.rpc("serving_reminder_claim", {
      _org_id: org.id,
      _send_date: clock.date,
      _service_date: serviceDate,
      _team_ids: pending.map((row) => row.team_id),
    });
    if (claimError) logError("serving_reminder_claim failed", claimError, { ids: { org: org.id } });
    if (claimError) throw new OrgRunError(`serving_reminder_claim failed: ${claimError.message}`, none);

    const teams = new Map(pending.map((row) => [row.team_id, row.teams!]));
    const byTeam = () => new Map<string, string[]>();
    const sentIds = byTeam();
    const releasedIds = byTeam();
    const droppedIds = byTeam();
    const record = (map: Map<string, string[]>, row: ClaimRow) =>
      map.set(row.team_id, [...(map.get(row.team_id) ?? []), row.profile_id]);
    const itemFailures: ItemFailure[] = [];
    const failedTeams = new Set<string>();

    // A settle that fails leaves the row claimed; the next firing claims it
    // again once it is stale. pushed_at keeps it from being pushed again, and
    // the idempotency key keeps Resend from sending it twice.
    const settle = async (teamId: string, values: Record<string, unknown>, ids: string[]) => {
      const failed = await update(org.id, teamId, clock.date, values, ids);
      if (failed) itemFailures.push({ item: teamId, error: failed });
    };

    const recipientOf = (row: ClaimRow): Recipient => {
      const team = teams.get(row.team_id)!;
      return {
        orgId: org.id,
        teamId: row.team_id,
        teamName: team.name,
        groupId: team.group_id,
        profileId: row.profile_id,
        email: row.email ?? "",
        firstName: row.first_name,
        preferredName: row.preferred_name,
        hasLogin: row.has_login,
        sendDate: clock.date,
        serviceDate,
      };
    };

    let sent = 0;
    let sendFailures = 0;
    const queue = [...(claimed ?? [])];

    // No push may go out any more: one did, or may have.
    const reached = new Set<ClaimRow>();
    // Every phone was refused, so a later firing may try again.
    const refused = new Set<ClaimRow>();
    const unsure = new Set<ClaimRow>(queue.filter((row) => row.was_pushed));
    const held = new Set<ClaimRow>();

    const toPush = queue.filter((row) => row.push_on && !row.was_pushed);
    if (toPush.length > 0) {
      // Before the push, so a firing cut off during it leaves "may have reached them".
      const marked: ClaimRow[] = [];
      for (const teamId of new Set(toPush.map((row) => row.team_id))) {
        const people = toPush.filter((row) => row.team_id === teamId);
        const failed = await update(org.id, teamId, clock.date, { pushed_at: deps.now.toISOString() }, people.map((row) => row.profile_id));
        if (failed) {
          itemFailures.push({ item: teamId, error: failed });
          for (const row of people) held.add(row);
        } else {
          marked.push(...people);
        }
      }
      if (marked.length > 0) {
        const notices = marked.map((row) => {
          const to = recipientOf(row);
          return servingPushNotice(to, servingReminderPushBody(serviceDate));
        });
        let outcomes: PushOutcome[];
        try {
          outcomes = await deps.pusher.pushEach(org.id, null, notices);
        } catch (err) {
          // Thrown before anything was sent: the phones could not be read.
          itemFailures.push({ item: org.id, error: `push failed: ${err instanceof Error ? err.message : String(err)}` });
          outcomes = marked.map(() => "refused");
        }
        const clear = byTeam();
        marked.forEach((row, i) => {
          if (outcomes[i] === "reached") {
            reached.add(row);
            record(sentIds, row);
            pushedNotices.set(notices[i], { org, row, recipient: recipientOf(row) });
          } else if (outcomes[i] === "unknown") {
            unsure.add(row);
          } else {
            if (outcomes[i] === "refused" || outcomes[i] === "unsent") refused.add(row);
            record(clear, row);
          }
        });
        for (const [teamId, ids] of clear) await settle(teamId, { pushed_at: null }, ids);
      }
    }

    const send = deps.sender(org);
    for (const row of queue) {
      if (reached.has(row)) continue;
      if (held.has(row)) {
        record(releasedIds, row);
        continue;
      }
      if (!row.email_on) {
        // A refused push can be tried again; a push that may have gone settles
        // the reminder. Anyone else can't be reached, which is their choice of
        // switches: their row is deleted, not marked sent, so the record stays
        // true and the pass counts as finished once everyone else is told.
        if (refused.has(row)) record(releasedIds, row);
        else if (unsure.has(row)) record(sentIds, row);
        else record(droppedIds, row);
        continue;
      }
      if (!rateLimited && !budgetExhausted && outOfTime()) budgetExhausted = true;
      if (budgetExhausted || rateLimited) {
        record(releasedIds, row);
        continue;
      }
      let outcome: SendOutcome;
      try {
        outcome = await send(recipientOf(row));
      } catch (err) {
        // A sender that throws (a link-mode read, say) fails this one
        // reminder: it is released, the team is recorded, the rest go on.
        outcome = "retry";
        if (!failedTeams.has(row.team_id)) {
          failedTeams.add(row.team_id);
          itemFailures.push({
            item: row.team_id,
            error: `send failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
      if (outcome === "sent") {
        sent++;
        record(sentIds, row);
      } else {
        if (outcome === "rate_limited" || outcome === "quota") rateLimited = true;
        else sendFailures++;
        record(releasedIds, row);
      }
    }

    // A delete that fails leaves the row to be claimed and dropped again by a later firing.
    for (const [teamId, ids] of droppedIds) {
      const { error: dropError } = await supabase
        .from("serving_reminder_sends")
        .delete()
        .eq("org_id", org.id)
        .eq("team_id", teamId)
        .eq("send_date", clock.date)
        .in("profile_id", ids);
      if (dropError) {
        logError("serving_reminder_sends delete failed", dropError, { ids: { org: org.id, team: teamId } });
        itemFailures.push({ item: teamId, error: `serving_reminder_sends delete failed: ${dropError.message}` });
      }
    }
    for (const [teamId, ids] of sentIds) await settle(teamId, { sent_at: deps.now.toISOString() }, ids);
    for (const [teamId, ids] of releasedIds) await settle(teamId, { claimed_at: null }, ids);

    return { sent, sendFailures, itemFailures };
  });

  const summary = summarize(results);

  // Expo's receipts can say that a push it took reached no phone after all.
  // Those people get the email they would have had, or another try later.
  for (const { notice, outcome } of await deps.pusher.finish()) {
    const pushed = pushedNotices.get(notice);
    if (!pushed) continue;
    const { org, row, recipient } = pushed;
    const fail = (error: string) => summary.failedItems.push({ org: org.id, item: row.team_id, error });
    if (row.email_on && !rateLimited && deps.elapsed() < deps.receiptBudgetMs) {
      let answer: SendOutcome;
      try {
        answer = await deps.sender(org)(recipient);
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
    const failed = await update(
      org.id, row.team_id, recipient.sendDate,
      { sent_at: null, claimed_at: null, ...(outcome === "unknown" ? {} : { pushed_at: null }) },
      [row.profile_id],
    );
    if (failed) fail(failed);
  }

  return { ...summary, due, budgetExhausted, rateLimited };
}
