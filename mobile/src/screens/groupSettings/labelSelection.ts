import type { MemberAdmin } from "@/data/peopleBackend";
import type { GenderFilter } from "@/shared/genderFilter";
import type { RosterIndex } from "@/shared/rosterFilter";
import { createStore } from "@/shared/store";

/**
 * The people chosen on Label members, with the group they are in: the sheet
 * that labels them is a screen of its own. People chosen in one group are
 * never labeled in another.
 */
export const labelSelection = createStore<{ groupId: string | null; chosen: ReadonlySet<string> }>({
  groupId: null,
  chosen: new Set(),
});

/** The chosen people who are still in the group, so one who left is neither counted nor labeled. */
export function chosenIn(
  state: { groupId: string | null; chosen: ReadonlySet<string> },
  groupId: string | null,
  memberships: MemberAdmin["memberships"],
): ReadonlySet<string> {
  if (!groupId || state.groupId !== groupId) return new Set();
  return new Set(memberships.filter((m) => state.chosen.has(m.profileId)).map((m) => m.profileId));
}

/** Each person's labels as the rules shared with the web take them; teams play no part here. */
export function labelIndex(applied: MemberAdmin["applied"]): RosterIndex {
  return {
    teamsByProfile: new Map(),
    labelsByProfile: new Map(Object.entries(applied).map(([profileId, ids]) => [profileId, new Set(ids)])),
  };
}

/** The Directory's gender choice as its link carries it; anything else shows everyone. */
export function genderFrom(param: string | undefined): GenderFilter {
  return param === "male" || param === "female" ? param : "all";
}
