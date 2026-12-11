// The role-change record's rows as sentences. Pure, so the copy is testable
// without a database; the page reads the rows and the names and hands them in.

import { PERMISSION_COPY, type GroupPermission } from "@/lib/groups/permissions";
import { formatInZone } from "@/lib/time/zone";

export interface RoleChangeRow {
  id: string;
  change: string;
  permission: GroupPermission | null;
  profile_id: string;
  actor_id: string | null;
  group_id: string;
  created_at: string;
}

export interface RoleChangeLine {
  id: string;
  /** What changed, e.g. "Sam Ortiz became a leader of Young Families." */
  text: string;
  /** Who did it and when, e.g. "By Dana Lee on Dec 10, 2026, 3:04 PM". */
  detail: string;
}

/** Shown when the row names nobody: a change made with no one signed in, or by someone since deleted. */
export const ACTOR_NOT_RECORDED = "Not recorded who did this";

const SENTENCES: Record<string, (person: string, group: string, permission: string) => string> = {
  leader_added: (person, group) => `${person} became a leader of ${group}.`,
  leader_removed: (person, group) => `${person} stopped being a leader of ${group}.`,
  permission_added: (person, group, permission) => `${person} was given ${permission} in ${group}.`,
  permission_removed: (person, group, permission) => `${person} lost ${permission} in ${group}.`,
  prayer_team_joined: (person, group) => `${person} joined the prayer team of ${group}.`,
  prayer_team_left: (person, group) => `${person} left the prayer team of ${group}.`,
};

/** "Dec 10, 2026, 3:04 PM" in the church's time zone. */
export function roleChangeTime(createdAt: string, timeZone: string): string {
  return formatInZone(createdAt, timeZone, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * One line of the list. `people` and `groups` map ids to the names to show;
 * a name that could not be read falls back to a plain word, never to an id.
 */
export function roleChangeLine(
  row: RoleChangeRow,
  people: ReadonlyMap<string, string>,
  groups: ReadonlyMap<string, string>,
  timeZone: string,
): RoleChangeLine {
  const person = people.get(row.profile_id) ?? "Someone";
  const group = groups.get(row.group_id) ?? "a group";
  const permission = row.permission ? PERMISSION_COPY[row.permission]?.label ?? "a permission" : "a permission";
  const sentence = SENTENCES[row.change];
  const actor = row.actor_id ? people.get(row.actor_id) : undefined;
  const when = roleChangeTime(row.created_at, timeZone);
  return {
    id: row.id,
    text: sentence ? sentence(person, group, permission) : `${person}'s role changed in ${group}.`,
    detail: actor ? `By ${actor} on ${when}` : `${ACTOR_NOT_RECORDED} · ${when}`,
  };
}
