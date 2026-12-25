// The monthly open dates for one team: who gets the push, who the email, and
// the emails that follow a push no phone got after all.
//
// Runs with the service key, so the church is in the query text. Free of the
// supabase-js import so it can be unit tested offline against the structural
// types.

import { chunk } from "./chunk.ts";
import type { ExpoPusher, UndeliveredPush } from "./expo-push.ts";
import { logError } from "./log.ts";
import { type EmailState, type PushFirstPerson, sendPushFirst } from "./push-first.ts";
import { openDatesPushBody, servingPushNotice } from "./serving-push.ts";
import { isOpenDatesRecipient, takesOpenDatesEmail, takesOpenDatesPush } from "./serving-recipients.ts";

// Keeps the IDs in one request within the URL length the API gateway takes.
const CHOICE_CHUNK = 200;

/** The email names this many open dates and links to the rest. */
export const MONTHLY_OPEN_DATES = 8;

export interface OpenDatesMember {
  id: string;
  first_name: string | null;
  preferred_name: string | null;
  email: string | null;
  email_announcements: boolean;
  role: string;
  has_login: boolean | null;
}

export interface MonthlyClient {
  from(table: "notification_choices"): {
    select(columns: string): {
      eq(column: "org_id", value: string): {
        in(column: "profile_id", values: string[]): PromiseLike<{
          data: Array<{ profile_id: string; push_serving: boolean }> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
}

export interface OpenDatesTeam {
  /** The church being processed, which every read here is held to. */
  orgId: string;
  groupId: string;
  teamId: string;
  teamName: string;
  /** Every date that still needs someone, soonest first. */
  openDates: readonly string[];
}

export type Settle = (undelivered: readonly UndeliveredPush[]) => Promise<void>;

export interface OpenDatesDeps {
  pusher: Pick<ExpoPusher, "pushEach">;
  /** Sends one member the email, which lists `listedDates`. */
  email: (member: OpenDatesMember & { email: string }, listedDates: readonly string[]) => Promise<EmailState>;
}

export interface OpenDatesSend {
  /** People told by a push or by an email, each once. */
  told: number;
  settle: Settle;
}

/**
 * Sends one team its open dates, push first. Throws, with nothing sent, when
 * the Push choices cannot be read.
 */
export async function sendTeamOpenDates(
  client: MonthlyClient,
  team: OpenDatesTeam,
  members: ReadonlyArray<OpenDatesMember | null | undefined>,
  deps: OpenDatesDeps,
): Promise<OpenDatesSend> {
  const { orgId, groupId, teamId, teamName, openDates } = team;
  const recipients = members.filter(isOpenDatesRecipient);
  const listedDates = openDates.slice(0, MONTHLY_OPEN_DATES);

  // Read here, not embedded: the choices hang off the profile, not the team.
  const pushServing = new Map<string, boolean>();
  for (const ids of chunk(recipients.map((m) => m.id), CHOICE_CHUNK)) {
    const { data, error } = await client
      .from("notification_choices")
      .select("profile_id, push_serving")
      .eq("org_id", orgId)
      .in("profile_id", ids);
    if (error) {
      logError("notification_choices query failed", error, { route: "send-serving-reminders", ids: { org: orgId, team: teamId } });
      throw new Error(`notification_choices query failed: ${error.message}`);
    }
    for (const c of data ?? []) pushServing.set(c.profile_id, c.push_serving);
  }

  // The push counts every open date, also the ones the email leaves out of its list.
  const pushBody = openDatesPushBody(openDates);

  const people = recipients.map((m): PushFirstPerson => ({
    profileId: m.id,
    push: takesOpenDatesPush(m, pushServing.get(m.id))
      ? servingPushNotice({ profileId: m.id, groupId, teamId, teamName }, pushBody)
      : null,
    email: takesOpenDatesEmail(m) ? () => deps.email(m, listedDates) : null,
  }));

  const { result, settle } = await sendPushFirst(orgId, people, {
    pusher: deps.pusher,
    onPushError: (err) => {
      logError("open dates pushes were not sent", err, { route: "send-serving-reminders", ids: { org: orgId, team: teamId } });
    },
  });
  return { told: result.told, settle };
}

/**
 * Reads the receipts once every team has been sent to. A person whose push a
 * receipt says no phone got has the email they would have had.
 */
export async function settleOpenDates(
  pusher: Pick<ExpoPusher, "finish" | "totals">,
  settles: readonly Settle[],
  wait: () => Promise<unknown>,
): Promise<void> {
  if (pusher.totals.sent > 0) await wait();
  const undelivered = await pusher.finish();
  for (const settle of settles) await settle(undelivered);
}
