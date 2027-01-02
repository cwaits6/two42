import type { MemberAccountsBackend } from "@/data/memberAccounts";
import type { PeopleBackend } from "@/data/peopleBackend";
import type { ServingAssignInput, ServingBackend, ServingWriteResult, TeamRosterRead } from "@/data/servingBackend";
import { unconfirmedMessage } from "@/screens/groupSettings/withoutAccountMessages";
import { toAssignable, type AssignableMember } from "@/shared/assignable";
import { spousesOnTeam } from "@/shared/couple";
import { failureMessage } from "@/shared/errorCopy";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";

export type Who = "both" | "one" | "spouse";
/** The person picked, and how much of their couple. */
export type Choice = { picked: string | null; who: Who };

/** The team's people and the rest of the group; a couple is offered together only when both are on the team. */
export function assignablePeople(read: TeamRosterRead): { members: AssignableMember[]; others: AssignableMember[] } {
  const spouseOf = spousesOnTeam(read.members);
  return {
    members: read.members.map((m) => toAssignable(m, read.members.find((other) => other.id === spouseOf.get(m.id)))),
    others: read.candidates.map((p) => toAssignable(p)),
  };
}

/** The choice the list opens on: whoever is on the date already. */
export function startingChoice(members: AssignableMember[], currentIds: string[]): Choice {
  const first = members.find((m) => m.id === currentIds[0]);
  if (currentIds.length === 2 && first?.spouse?.id === currentIds[1]) return { picked: first.id, who: "both" };
  return { picked: currentIds.length === 1 ? currentIds[0] : null, who: "one" };
}

export function choosing(members: AssignableMember[], id: string): Choice {
  return { picked: id, who: members.find((m) => m.id === id)?.spouse ? "both" : "one" };
}

export function chosenIds(members: AssignableMember[], { picked, who }: Choice): string[] {
  if (!picked) return [];
  const spouse = members.find((m) => m.id === picked)?.spouse;
  if (spouse && who === "both") return [picked, spouse.id];
  return spouse && who === "spouse" ? [spouse.id] : [picked];
}

export function matchingPeople(people: AssignableMember[], query: string): AssignableMember[] {
  const q = query.trim().toLowerCase();
  return q ? people.filter((m) => m.name.toLowerCase().includes(q)) : people;
}

/** "Henry & Chloe Mockingham are serving on Nov 8." `day` is how the date reads in a message. */
export function servingLine(members: AssignableMember[], ids: string[], day: string): string {
  const first = members.find((m) => m.id === ids[0]);
  if (!first) return "Saved.";
  return ids.length === 2 && first.spouse
    ? `${first.spouse.coupleName} are serving on ${day}.`
    : `${first.name} is serving on ${day}.`;
}

type Steps = Pick<ServingBackend, "servingAssign" | "servingSetMember">;
type NewSteps = Steps & Pick<PeopleBackend, "addMemberWithoutAccount"> & Pick<MemberAccountsBackend, "inviteMember">;
type Target = ServingAssignInput & { teamName: string };

/** Puts people on the date. A request that breaks answers as one that never landed. */
export function assign(steps: Pick<Steps, "servingAssign">, target: ServingAssignInput, ids: string[]): Promise<ServingWriteResult> {
  const input = { teamId: target.teamId, date: target.date, signupId: target.signupId };
  return steps
    .servingAssign(input, ids)
    .catch(() => ({ ok: false, message: failureMessage(input.signupId ? "change who's serving" : "add them to the date", "network") }));
}

function joinTeam(steps: Steps, target: Target, person: { id: string; name: string }): Promise<ServingWriteResult> {
  return steps
    .servingSetMember({ id: person.id, name: person.name }, { id: target.teamId, name: target.teamName }, true)
    .catch(() => ({ ok: false, message: failureMessage(`add ${person.name} to ${target.teamName}`, "network") }));
}

const dateNotSaved = (name: string, teamName: string, why: string) =>
  `Added ${name} to ${teamName}, but the date wasn't saved: ${why}`;

/**
 * Adds someone in the group to the team, then puts them on the date. A date that fails leaves them
 * on the team, and the message says so.
 */
export async function joinThenAssign(
  steps: Steps,
  target: Target,
  person: { id: string; name: string },
): Promise<ServingWriteResult & { joined: boolean }> {
  const joined = await joinTeam(steps, target, person);
  if (!joined.ok) return { ok: false, joined: false, message: joined.message };
  const dated = await assign(steps, target, [person.id]);
  return dated.ok
    ? { ok: true, joined: true, message: "" }
    : { ok: false, joined: true, message: dateNotSaved(person.name, target.teamName, dated.message) };
}

export type AddNewResult =
  /** Nobody was added, and the messages belong beside the fields. */
  | { added: false; errors: WithoutAccountErrors }
  /** Added, or possibly added: the words for the team's page, and whether every step was done. */
  | { added: true; result: ServingWriteResult };

/**
 * Adds someone who does not use two42 to the group, then the team, then the date, then sends their
 * invite. It stops at the first step that fails and keeps the ones before. An add with no answer
 * may have landed and would make a second person if sent again, so nothing follows it.
 */
export async function addSomeoneNew(
  steps: NewSteps,
  target: Target & { groupId: string; groupName: string; day: string },
  draft: WithoutAccountDraft,
  invite: boolean,
): Promise<AddNewResult> {
  const name = `${draft.firstName.trim()} ${draft.lastName.trim()}`;
  const stopped = (message: string): AddNewResult => ({ added: true, result: { ok: false, message } });

  const added = await steps
    .addMemberWithoutAccount(target.groupId, draft)
    .catch(() => ({ added: false, id: undefined, unknown: true as const, errors: null }));
  if (added.unknown) return stopped(unconfirmedMessage(draft));
  if (!added.added || !added.id) return { added: false, errors: added.errors ?? { firstName: "Could not add this member." } };
  // Saved without the email or phone: the person is in, and no invite can go.
  const refusal = added.errors ? Object.values(added.errors)[0] : undefined;
  const withRefusal = (message: string) => (refusal ? `${message} ${refusal}` : message);
  const person = { id: added.id, name };

  const joined = await joinTeam(steps, target, person);
  if (!joined.ok) return stopped(withRefusal(`Added ${name} to ${target.groupName}. ${joined.message}`));

  const dated = await assign(steps, target, [person.id]);
  if (!dated.ok) return stopped(withRefusal(dateNotSaved(name, target.teamName, dated.message)));

  const serving = withRefusal(`${name} is serving on ${target.day}.`);
  const email = draft.email.trim();
  if (refusal || !invite || !email) return { added: true, result: { ok: true, message: serving } };

  const sent = await steps
    .inviteMember(target.groupId, person.id, email)
    .catch(() => ({ sent: false as const, error: failureMessage("send the invite", "network") }));
  if (!sent.sent) return stopped(`${name} is serving on ${target.day}, but the invite wasn't sent: ${sent.error}`);
  return { added: true, result: { ok: true, message: `${serving} We emailed them an invite to two42.` } };
}
