// Copied from lib/serving/couple.ts in the web app; keep the two in step.
/** The two household roles that make a couple; nobody else is offered a spouse choice. */
export const COUPLE_RELATIONSHIPS = ["primary", "spouse"] as const;

export function isCoupleMember(p: { family_id: string | null; relationship: string | null }): p is {
  family_id: string;
  relationship: "primary" | "spouse";
} {
  return p.family_id !== null && (COUPLE_RELATIONSHIPS as readonly string[]).includes(p.relationship ?? "");
}

/**
 * Each team member's spouse on the same team, by id: the other primary or
 * spouse of their household. A household with more than two such people on
 * the team names no pair, so nobody is offered the wrong spouse.
 */
export function spousesOnTeam(
  members: { id: string; family_id: string | null; relationship: string | null }[],
): Map<string, string> {
  const households = new Map<string, string[]>();
  for (const m of members) {
    if (!isCoupleMember(m)) continue;
    households.set(m.family_id, [...(households.get(m.family_id) ?? []), m.id]);
  }
  const spouses = new Map<string, string>();
  for (const ids of households.values()) {
    if (ids.length !== 2) continue;
    spouses.set(ids[0], ids[1]);
    spouses.set(ids[1], ids[0]);
  }
  return spouses;
}
