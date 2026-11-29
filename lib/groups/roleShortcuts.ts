import { ABILITY_COPY, GROUP_ABILITIES, type GroupAbility } from "@/lib/groups/abilities";

// Roles are shortcuts that tick abilities in the Abilities section. They are
// never stored, and no policy or behavior may key on a role name: the database
// knows only abilities, so this list changes without a migration.
export const ROLE_SHORTCUTS: readonly { name: string; abilities: readonly GroupAbility[] }[] = [
  { name: "Co-leader", abilities: GROUP_ABILITIES },
  { name: "Event planner", abilities: ["calendar", "announcements"] },
  { name: "Welcomer", abilities: ["members"] },
  { name: "Teacher", abilities: ["lessons", "announcements"] },
  { name: "Serving coordinator", abilities: ["teams"] },
  { name: "Supper club coordinator", abilities: ["supper_club", "calendar"] },
  { name: "Prayer moderator", abilities: ["prayer"] },
  { name: "Communications", abilities: ["announcements"] },
  { name: "Treasurer", abilities: ["giving"] },
];

/** Choosing a role adds its ticks to the ones already there. */
export function addRole(ticks: Iterable<GroupAbility>, role: string): Set<GroupAbility> {
  const next = new Set(ticks);
  for (const ability of ROLE_SHORTCUTS.find((r) => r.name === role)?.abilities ?? []) next.add(ability);
  return next;
}

/**
 * A role the ticks match (shown pressed) is taken back off: its abilities go,
 * except those another matching role still needs. Any other role is added.
 */
export function toggleRole(ticks: Iterable<GroupAbility>, role: string): Set<GroupAbility> {
  const held = new Set(ticks);
  const matched = matchingRoles(held);
  if (!matched.includes(role)) return addRole(held, role);
  const kept = new Set(
    ROLE_SHORTCUTS.filter((r) => r.name !== role && matched.includes(r.name)).flatMap((r) => r.abilities),
  );
  for (const ability of ROLE_SHORTCUTS.find((r) => r.name === role)?.abilities ?? []) {
    if (!kept.has(ability)) held.delete(ability);
  }
  return held;
}

function sameSet(a: ReadonlySet<GroupAbility>, b: ReadonlySet<GroupAbility>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/**
 * The fewest role names whose ticks together match these exactly, in list
 * order, or none. Every ability is Co-leader.
 */
export function matchingRoles(ticks: Iterable<GroupAbility>): string[] {
  const held = new Set(ticks);
  if (held.size === 0) return [];
  if (held.size === GROUP_ABILITIES.length) return [ROLE_SHORTCUTS[0].name];

  const roles = ROLE_SHORTCUTS.slice(1);
  let best: number[] | null = null;
  for (let mask = 1; mask < 1 << roles.length; mask++) {
    const picked = roles.flatMap((_, i) => (mask & (1 << i) ? [i] : []));
    if (best && picked.length >= best.length) continue;
    const union = new Set(picked.flatMap((i) => roles[i].abilities));
    if (sameSet(union, held)) best = picked;
  }
  return best ? best.map((i) => roles[i].name) : [];
}

/**
 * What a person's row says: the role names their ticks match exactly, joined
 * with " · "; otherwise their ability names.
 */
export function abilitySummary(ticks: Iterable<GroupAbility>): string {
  const held = new Set(ticks);
  const roles = matchingRoles(held);
  if (roles.length > 0) return roles.join(" · ");
  return [...held]
    .map((ability) => ABILITY_COPY[ability].name)
    .sort((a, b) => a.localeCompare(b))
    .join(", ");
}
