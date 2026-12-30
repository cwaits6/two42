import type { MemberAdmin } from "@/data/peopleBackend";
import type { GenderFilter } from "@/shared/genderFilter";
import type { RosterIndex } from "@/shared/rosterFilter";
import { createStore } from "@/shared/store";

import type { NoticeMessage } from "./Notice";

/**
 * The people chosen on Label members, with the group they are in: the sheet
 * that labels them is a screen of its own. People chosen in one group are
 * never labeled in another.
 */
export const labelSelection = createStore<{ groupId: string | null; chosen: ReadonlySet<string> }>({
  groupId: null,
  chosen: new Set(),
});

/** Whether a label is being saved. Kept here because the sheet can close, and open again, before the save ends. */
export const labelSaving = createStore(false);

/** How many label saves have ended. Labels read before the latest one may show what it replaced. */
export const labelSaves = createStore(0);

/** Why a label wasn't saved, when its sheet closed first: for Label members while it is open, else for the Directory. */
export const labelRefusal = createStore<
  ({ on: "label-members"; groupId: string } | { on: "directory" }) & { notice: NoticeMessage } | null
>(null);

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
