// Copied from lib/serving/teamRequests.ts in the web app; keep the two in step.
// Asking to join a team: the copy, and the rules the screens share. The
// database decides who can ask, see and answer; these only choose what a
// screen shows from what it said.

/** What serving_team_access() says about one team, for the person asking. */
export interface TeamAccess {
  team_id: string;
  signups_on: boolean;
  sees_dates: boolean;
  can_answer: boolean;
  on_team: boolean;
  /** When the person's own waiting request was made; null when none waits. */
  request_asked_at: string | null;
  can_open: boolean;
}

export const TEAM_REQUEST_COPY = {
  setting: "People can ask to join",
  ask: "Ask to join",
  sent: "Request sent",
  cancel: "Cancel request",
  approve: "Approve",
  decline: "Decline",
  invite: "You can ask to join this team.",
  waiting: "Your request is waiting for an answer.",
  cancelled: "Request cancelled.",
  askFailed: "Couldn't send your request. Try again.",
  cancelFailed: "Couldn't cancel your request. Try again.",
  notTaking: "This team isn't taking requests right now.",
  alreadyOn: "You're already on this team.",
  alreadyAnswered: "Your request was already answered.",
  heading: "Asked to join",
  declined: "Request declined.",
  notWaiting: "That request isn't waiting anymore.",
  answerFailed: "Couldn't update the request. Try again.",
  notLoaded: "Couldn't load the requests. Try again.",
  cardInvite: "You can ask to join",
  toDoDetail: "Approve or decline",
} as const;

const NOT_TAKING = "TJ002";
const ALREADY_ON = "TJ003";
const NOT_WAITING = "TJ004";
const ALREADY_ANSWERED = "TJ005";

type Failure = { code?: string | null } | null | undefined;

/** What to tell a person whose request could not be sent. */
export function askFailure(error: Failure): string {
  if (error?.code === NOT_TAKING) return TEAM_REQUEST_COPY.notTaking;
  if (error?.code === ALREADY_ON) return TEAM_REQUEST_COPY.alreadyOn;
  return TEAM_REQUEST_COPY.askFailed;
}

/** What to tell a person whose request could not be cancelled. */
export function cancelFailure(error: Failure): string {
  if (error?.code === ALREADY_ANSWERED) return TEAM_REQUEST_COPY.alreadyAnswered;
  return TEAM_REQUEST_COPY.cancelFailed;
}

/** True when someone else answered first, or the request is gone. */
export function isNotWaiting(error: Failure): boolean {
  return error?.code === NOT_WAITING;
}

/** What to tell a person whose answer did not go through. */
export function answerFailure(error: Failure): string {
  return isNotWaiting(error) ? TEAM_REQUEST_COPY.notWaiting : TEAM_REQUEST_COPY.answerFailed;
}

/** After approving: "{name} is on the team." */
export function approvedLine(name: string): string {
  return `${name} is on the team.`;
}

type AskFacts = Pick<TeamAccess, "can_answer" | "on_team" | "request_asked_at">;

/**
 * Whether to offer Ask to join. A person who can answer for the team is not
 * offered it: they can already add themselves.
 */
export function canAsk(takesRequests: boolean, access: AskFacts | null | undefined): boolean {
  return takesRequests && !!access && !access.on_team && !access.can_answer && !access.request_asked_at;
}

/** The line on a team's card: "Request sent", "You can ask to join", or none. */
export function requestCardLine(takesRequests: boolean, access: AskFacts | null | undefined): string | null {
  if (access?.request_asked_at && !access.on_team) return TEAM_REQUEST_COPY.sent;
  return canAsk(takesRequests, access) ? TEAM_REQUEST_COPY.cardInvite : null;
}

const HELP_START = "Members of the group who aren't on this team can ask to join it.";

/** The help under the team's setting, by who can approve for that team. */
export function requestSettingHelp(team: { isPrayerTeam: boolean; givesPermissions: boolean }): string {
  if (team.givesPermissions) return `${HELP_START} Only a leader can approve.`;
  if (team.isPrayerTeam) return `${HELP_START} Only a leader or the team's lead can approve.`;
  return `${HELP_START} Requests wait on the team's page until someone approves or declines them.`;
}

/** Home's To do line: "1 person asked to join Greeters". */
export function requestToDoTitle(count: number, teamName: string): string {
  return count === 1 ? `1 person asked to join ${teamName}` : `${count} people asked to join ${teamName}`;
}
