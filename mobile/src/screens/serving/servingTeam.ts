import type { ServingSignup, ServingTeamRead } from "@/data/servingBackend";
import { formatMonth, formatServingDate, openDatesLine, pastServiceDates } from "@/shared/servingDates";
import { ownSignupLabel, personName, signupDisplayName } from "@/shared/servingDisplay";
import { canAsk } from "@/shared/teamRequests";

import { ownDateAction, staysLine, whoStays } from "./signupChoices";

export type ScheduleEntry = {
  id: string;
  date: string;
  createdBy: string;
  /** A leader or the team's lead filled the date, so either can change who is on it. */
  assigned: boolean;
  attendeeIds: string[];
  /** The name others see: "David & Lena Reyes". */
  label: string;
  /** What the viewer sees on their own date: "You", "You & Ben". */
  ownLabel: string;
  /** The names of the people on the date who stay when the viewer cancels: anyone but the viewer and their spouse. */
  stays: string[];
};

export type ScheduleRow = {
  date: string;
  /** "Sun, Nov 8" */
  label: string;
  entry: ScheduleEntry | null;
  /** The viewer is on the date, or signed up for it and nobody but their spouse is on it. */
  mine: boolean;
};

export type TeamPage = {
  name: string;
  color: string | null;
  /** The line under the name: open dates while people sign up, else the team's description. */
  subtitle: string | null;
  signUpsOn: boolean;
  /**
   * The viewer sees the team's dates: they are on the team or manage it, and sign-ups are on or
   * they can turn them on. Nobody else is given a date, a count of open dates or the past dates.
   */
  showDates: boolean;
  /** Ask to join, or the viewer's own request that waits; null when the page offers neither. */
  request: "ask" | "sent" | null;
  /** The viewer can approve or decline the team's requests. */
  canAnswer: boolean;
  canSignUp: boolean;
  /** A team lead or anyone who manages the group's teams. */
  canManage: boolean;
  months: { title: string; rows: ScheduleRow[] }[];
  /** Every past date from the earliest sign-up on, newest first; `name` is null where nobody signed up. */
  history: { date: string; label: string; name: string | null }[];
};

export const SIGN_UPS_OFF = "Signing up is off for this team. Turn it on in Team settings.";

function toEntry(signup: ServingSignup, userId: string, self: ServingTeamRead["self"]): ScheduleEntry {
  // Whoever tapped Sign up comes first in a couple's name.
  const attendees = [...signup.attendees].sort((a, b) =>
    a.id === signup.created_by ? -1 : b.id === signup.created_by ? 1 : 0,
  );
  return {
    id: signup.id,
    date: signup.service_date,
    createdBy: signup.created_by ?? "",
    assigned: !!signup.assigned_by,
    attendeeIds: attendees.map((a) => a.id),
    label: signupDisplayName(attendees),
    ownLabel: ownSignupLabel(attendees, userId),
    stays: [
      ...whoStays({ id: userId, ...self }, attendees, signup.hidden ?? 0).map(personName),
      ...Array.from({ length: signup.hidden ?? 0 }, () => "Someone"),
    ],
  };
}

export function isMine(entry: ScheduleEntry, userId: string): boolean {
  return ownDateAction(entry, userId, false) !== null;
}

/** The team page as the viewer gets it. `manages` is the group's Teams permission. */
export function teamPage(read: ServingTeamRead, userId: string, manages: boolean): TeamPage {
  const { today, dates } = read;
  const isTeamLead = read.membership?.is_leader === true;
  const canManage = manages || isTeamLead;
  const signUpsOn = read.access.signups_on;
  const showDates = read.access.sees_dates && (signUpsOn || canManage);
  const waiting = !!read.access.request_asked_at && read.membership === null;
  const entries = new Map(read.signups.map((s) => [s.service_date, toEntry(s, userId, read.self)]));

  const months = new Map<string, ScheduleRow[]>();
  for (const date of dates) {
    const entry = entries.get(date) ?? null;
    const key = date.slice(0, 7);
    months.set(key, [
      ...(months.get(key) ?? []),
      { date, label: formatServingDate(date, today), entry, mine: !!entry && isMine(entry, userId) },
    ]);
  }

  const past = new Map(read.past.map((s) => [s.service_date, toEntry(s, userId, read.self)]));
  const earliest = read.past.at(-1)?.service_date ?? null;

  return {
    name: read.team.name,
    color: read.team.color,
    subtitle: signUpsOn && showDates ? openDatesLine(dates, (d) => !entries.has(d), today) : read.team.description || null,
    signUpsOn,
    showDates,
    request: waiting ? "sent" : canAsk(read.team.join_requests_open, read.access) ? "ask" : null,
    canAnswer: read.access.can_answer,
    canSignUp: read.membership !== null || manages,
    canManage,
    months: [...months.values()].map((rows) => ({ title: formatMonth(rows[0].date, today), rows })),
    history: earliest
      ? pastServiceDates(earliest, today).map((date) => ({
          date,
          label: formatServingDate(date, today),
          name: past.get(date)?.label ?? null,
        }))
      : [],
  };
}

/** The alert that confirms a cancel, in the web's words: the viewer's own date, or someone else's a manager removes. */
export function cancelPrompt(row: ScheduleRow): { title: string; message?: string; confirm: string } {
  if (row.mine) {
    return {
      title: `Cancel your serving for ${row.label}?`,
      message: row.entry?.stays.length ? staysLine(row.entry.stays) : "That date will open back up for someone else.",
      confirm: "Cancel serving",
    };
  }
  return { title: `Remove ${row.entry?.label ?? "Someone"} from ${row.label}?`, confirm: "Remove from date" };
}
