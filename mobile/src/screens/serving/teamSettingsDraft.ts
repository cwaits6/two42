import type { ServingSettingsInput, ServingTeamSettings } from "@/data/servingBackend";
import { failureMessage } from "@/shared/errorCopy";
import { DEFAULT_SEND_HOUR } from "@/shared/servingReminders";
import { TEAM_REQUEST_COPY } from "@/shared/teamRequests";
import { blockError, DEFAULT_TEAM_DATES, windowWeeksError } from "@/shared/servingDates";

/** Team settings as the form holds them; the weeks stay text until saved. */
export type SettingsDraft = {
  enabled: boolean;
  reminderDays: number[];
  schedule: "rolling" | "set";
  windowWeeks: string;
  dateFrom: string;
  dateTo: string;
  extraWeeks: number;
  sendHour: number;
  /** The hour is stored only once someone picks one, so an untouched team stays "not chosen". */
  sendHourChosen: boolean;
  /** The Team chat switch, which is saved apart from the row the rest make. */
  teamChat: boolean;
  /** The "People can ask to join" switch, saved apart too. */
  requests: boolean;
};

export const TEAM_CHAT_HELP =
  "Gives everyone on the team one chat in the two42 app. Turning it off hides the chat and stops new messages; the messages already sent are kept and show again when you turn it back on. New members see messages from when they joined.";
export const TEAM_CHAT_NOT_CHANGED = "The other settings were saved. Couldn’t change Team chat. Try again.";
export const TEAM_REQUESTS_NOT_CHANGED = `The other settings were saved. ${failureMessage(`change ${TEAM_REQUEST_COPY.setting}`)}`;

/**
 * The form's starting values, the web dialog's defaults for a team never saved. `teamChat`: whether
 * the team's chat is on; `requests`: whether people can ask to join.
 */
export function settingsDraft(settings: ServingTeamSettings | null, teamChat = true, requests = false): SettingsDraft {
  return {
    enabled: settings?.enabled ?? false,
    reminderDays: settings?.reminder_days ?? [4, 5],
    schedule: settings?.schedule ?? "rolling",
    windowWeeks: String(settings?.window_weeks ?? DEFAULT_TEAM_DATES.window_weeks),
    dateFrom: settings?.date_from ?? "",
    dateTo: settings?.date_to ?? "",
    extraWeeks: settings?.extra_weeks ?? 0,
    sendHour: settings?.send_hour ?? DEFAULT_SEND_HOUR,
    sendHourChosen: false,
    teamChat,
    requests,
  };
}

/** What "People can ask to join" is to be set to, or null when the switch is where it was. */
export function requestsChange(saved: SettingsDraft, draft: SettingsDraft): boolean | null {
  return draft.requests === saved.requests ? null : draft.requests;
}

/** What Team chat is to be set to, or null when the switch is where it was. */
export function teamChatChange(saved: SettingsDraft, draft: SettingsDraft): boolean | null {
  return draft.teamChat === saved.teamChat ? null : draft.teamChat;
}

/** The date pickers can't be empty, so Set dates starts with the dates they show: From today, To a week later. */
export function withSchedule(draft: SettingsDraft, schedule: SettingsDraft["schedule"], today: Date): SettingsDraft {
  if (schedule !== "set") return { ...draft, schedule };
  const dateFrom = draft.dateFrom || dateKey(today);
  const from = keyDate(dateFrom, today);
  const weekLater = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7);
  return { ...draft, schedule, dateFrom, dateTo: draft.dateTo || dateKey(weekLater) };
}

/** The web dialog's field errors: the weeks for Rolling, the dates for Set dates. */
export function settingsErrors(draft: SettingsDraft): { weeks?: string; dates?: string } {
  return {
    weeks: draft.schedule === "rolling" ? windowWeeksError(draft.windowWeeks) : undefined,
    dates: draft.schedule === "set" ? blockError(draft.dateFrom, draft.dateTo) : undefined,
  };
}

/** The row the web dialog writes: a Set dates team keeps its stored weeks. */
export function settingsInput(draft: SettingsDraft, settings: Pick<ServingTeamSettings, "window_weeks" | "send_hour"> | null): ServingSettingsInput {
  return {
    enabled: draft.enabled,
    reminder_days: [...draft.reminderDays].sort((a, b) => a - b),
    schedule: draft.schedule,
    window_weeks:
      draft.schedule === "rolling" ? Number(draft.windowWeeks) : (settings?.window_weeks ?? DEFAULT_TEAM_DATES.window_weeks),
    date_from: draft.schedule === "set" ? draft.dateFrom : null,
    date_to: draft.schedule === "set" ? draft.dateTo : null,
    extra_weeks: draft.extraWeeks,
    send_hour: draft.sendHourChosen ? draft.sendHour : (settings?.send_hour ?? null),
  };
}

/** Turns a reminder day on or off, keeping the days in week order. */
export function toggleDay(days: number[], day: number): number[] {
  return (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]).sort((a, b) => a - b);
}

/** "2026-12-07" for the picker's local date, and back. */
export function dateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function keyDate(key: string, fallback: Date): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : fallback;
}
