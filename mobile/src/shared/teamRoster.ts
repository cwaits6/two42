// Copied from components/serving/TeamRoster.tsx in the web app; keep the two in step.

export interface TeamRosterPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix?: string | null;
  avatar_url: string | null;
  family_id: string | null;
  relationship: string | null;
  /** False for a member a leader added who cannot sign in. Absent means true. */
  has_login?: boolean;
}

const COUPLE = ["primary", "spouse"];

/**
 * The candidate's spouse among the people who could be added, if any. `coupleHouseholds` are the
 * households with exactly two people stored as Primary or Spouse, counting those the viewer can't
 * see; in any other, which of them is the spouse isn't known.
 */
export function spouseAmong(
  person: TeamRosterPerson,
  candidates: TeamRosterPerson[],
  coupleHouseholds: readonly string[],
): TeamRosterPerson | null {
  if (!person.family_id || !COUPLE.includes(person.relationship ?? "")) return null;
  if (!coupleHouseholds.includes(person.family_id)) return null;
  return (
    candidates.find(
      (c) => c.id !== person.id && c.family_id === person.family_id && COUPLE.includes(c.relationship ?? ""),
    ) ?? null
  );
}
