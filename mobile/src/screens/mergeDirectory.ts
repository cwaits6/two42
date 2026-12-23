import type { DirectoryRead } from "@/data/types";
import { applyLiveDetails } from "@/shared/liveDetails";
import type { LiveDirectoryOn } from "@/shared/livePlan";

/**
 * The directory with the details the church shows live from its records filled in; `live` is null for a
 * church that shows none. `held` is the people and households as two42 holds them, without those details
 * and without the hidden people, who never reach a saved contact.
 */
export type Directory = DirectoryRead & {
  live: LiveDirectoryOn | null;
  held: Pick<DirectoryRead, "people" | "households">;
};

/** The live details are private, so none is filled in on a hidden row, the viewer's own included. */
export function mergeDirectory(read: DirectoryRead, live: LiveDirectoryOn | null): Directory {
  const listed = read.people.filter((p) => !p.hidden);
  const { members, families } = applyLiveDetails(listed, read.households, live);
  return {
    ...read,
    people: [...members, ...read.people.filter((p) => p.hidden)],
    households: families,
    live,
    held: { people: listed, households: read.households },
  };
}
