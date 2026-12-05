import type { HideableField, LiveDirectoryOn } from "@/shared/livePlan";

/** The live details with one the viewer just hid marked hidden, as the next read will return it. */
export function withHidden(live: LiveDirectoryOn, field: HideableField): LiveDirectoryOn {
  const { person, household } = live.canHide;
  if (field === "birthday") {
    return person ? { ...live, people: { ...live.people, [person]: { ...live.people[person], birthday: { state: "hidden" } } } } : live;
  }
  if (!household) return live;
  return { ...live, households: { ...live.households, [household]: { ...live.households[household], [field]: { state: "hidden" } } } };
}
