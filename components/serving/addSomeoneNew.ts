import type {
  WithoutAccountDraft,
  WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";
import { sendMemberInvite } from "@/components/directory/roster/memberInvite";
import { addMemberWithoutAccount } from "@/components/directory/roster/withoutAccountClient";
import { failureMessage } from "@/lib/errorCopy";
import { setGroupMembership } from "@/lib/groups/memberGroups";
import { ASSIGN_CHANGE_COPY, ASSIGN_TAKEN_COPY } from "@/lib/serving/assignCopy";

export interface AddSomeoneNewInput {
  groupId: string;
  groupName: string;
  teamId: string;
  teamName: string;
  /** "YYYY-MM-DD" */
  date: string;
  /** How the date reads in a message, e.g. "Nov 8". */
  dateLabel: string;
  /** The date's signup when changing who is on it. */
  signupId?: string;
  draft: WithoutAccountDraft;
  /** Send Invite to two42 once they are on the date. Ignored without an email. */
  invite: boolean;
}

/** Puts a team member, or a couple on the team, on a date: the request Who's serving? sends. */
export async function assignToDate(
  input: { teamId: string; date: string; signupId?: string },
  profileIds: string[],
): Promise<string | null> {
  const changing = Boolean(input.signupId);
  const action = changing ? "change who's serving" : "add them to the date";
  try {
    const res = await fetch("/api/serving/assignments", {
      method: changing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        changing
          ? { signupId: input.signupId, profileIds }
          : { teamId: input.teamId, serviceDate: input.date, profileIds },
      ),
    });
    if (res.ok) return null;
    return failureMessage(action, res.status, changing ? ASSIGN_CHANGE_COPY : ASSIGN_TAKEN_COPY);
  } catch {
    return failureMessage(action, "network");
  }
}

/**
 * Adds someone in the group to the team, then puts them on the date: the two
 * requests the app already makes, in order, so each keeps its own checks.
 * A date that fails leaves them on the team, and the message says so.
 */
export async function addToTeamThenDate(
  input: { teamId: string; teamName: string; date: string; signupId?: string },
  person: { id: string; name: string },
  steps: Pick<AddSomeoneNewSteps, "joinTeam" | "assign"> = STEPS,
): Promise<{ joined: boolean; error: string | null }> {
  const teamError = await steps.joinTeam(
    { id: person.id, name: person.name },
    { id: input.teamId, name: input.teamName },
    true,
  );
  if (teamError) return { joined: false, error: teamError };
  const dateError = await steps.assign(input, [person.id]);
  return {
    joined: true,
    error: dateError ? `Added ${person.name} to ${input.teamName}, but the date wasn't saved: ${dateError}` : null,
  };
}

export interface AddSomeoneNewSteps {
  add: typeof addMemberWithoutAccount;
  joinTeam: typeof setGroupMembership;
  assign: typeof assignToDate;
  invite: typeof sendMemberInvite;
}

const STEPS: AddSomeoneNewSteps = {
  add: addMemberWithoutAccount,
  joinTeam: setGroupMembership,
  assign: assignToDate,
  invite: sendMemberInvite,
};

export type AddSomeoneNewResult =
  /** Not added: nothing was saved, and the messages belong beside the fields. */
  | { ok: false; step: "add"; errors: WithoutAccountErrors }
  /** Stopped partway. The steps before `step` stay done. */
  | { ok: false; step: "team" | "date" | "invite"; profileId: string; message: string }
  /** On the date. `message` is a warning to show alongside, when there is one. */
  | { ok: true; profileId: string; message: string; warning: boolean };

/**
 * Adds someone who does not use two42 to the group, then to the team, then
 * to the date, then sends their invite. Each step is the request the app
 * already makes for it alone, so each keeps its own permission and tenancy
 * checks. It stops at the first step that fails and keeps the ones before.
 */
export async function addSomeoneNew(
  input: AddSomeoneNewInput,
  steps: AddSomeoneNewSteps = STEPS,
): Promise<AddSomeoneNewResult> {
  const name = `${input.draft.firstName.trim()} ${input.draft.lastName.trim()}`;

  const added = await steps.add(input.groupId, input.draft);
  if (!added.id) return { ok: false, step: "add", errors: added.errors ?? { firstName: "Could not add this member." } };
  const profileId = added.id;
  // Saved without the email or phone: the person is in, and no invite can go.
  const refusal = added.errors ? Object.values(added.errors)[0] : undefined;
  const withRefusal = (message: string) => (refusal ? `${message} ${refusal}` : message);

  const teamError = await steps.joinTeam({ id: profileId, name }, { id: input.teamId, name: input.teamName }, true);
  if (teamError) {
    return { ok: false, step: "team", profileId, message: withRefusal(`Added ${name} to ${input.groupName}. ${teamError}`) };
  }

  const dateError = await steps.assign(input, [profileId]);
  if (dateError) {
    return {
      ok: false,
      step: "date",
      profileId,
      message: withRefusal(`Added ${name} to ${input.teamName}, but the date wasn't saved: ${dateError}`),
    };
  }

  const serving = `${name} is serving on ${input.dateLabel}.`;
  if (refusal) return { ok: true, profileId, message: `${serving} ${refusal}`, warning: true };

  const email = input.draft.email.trim();
  if (!input.invite || !email) return { ok: true, profileId, message: serving, warning: false };

  const sent = await steps.invite(input.groupId, profileId, email);
  if (!sent.sent) {
    return {
      ok: false,
      step: "invite",
      profileId,
      message: `${name} is serving on ${input.dateLabel}, but the invite wasn't sent: ${sent.error}`,
    };
  }
  return { ok: true, profileId, message: `${serving} We emailed them an invite to two42.`, warning: false };
}
