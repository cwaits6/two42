import { applyLiveDetails } from "@/components/directory/liveDetails";
import type { LiveDirectory } from "@/lib/integrations/records/livePlan";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

/**
 * The directory's people with the live details filled in, and the hidden people
 * after them. The live details are private, so none attaches to a hidden row,
 * the viewer's own included.
 */
export function mergeDirectory(
  members: DirectoryProfile[],
  hidden: DirectoryProfile[],
  families: FamilyDirectoryFull[],
  live: LiveDirectory | null,
): { listed: DirectoryProfile[]; people: DirectoryProfile[]; families: FamilyDirectoryFull[] } {
  const merged = applyLiveDetails(members, families, live);
  return {
    listed: merged.members,
    people: hidden.length === 0 ? merged.members : [...merged.members, ...hidden],
    families: merged.families,
  };
}
