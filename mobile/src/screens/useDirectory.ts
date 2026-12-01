import type { DirectoryHousehold, DirectoryPerson } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";

export type Directory = { people: DirectoryPerson[]; households: DirectoryHousehold[] };

/** The group's people and households, as RLS lets this member see them. */
export function useDirectory(route: string) {
  const { viewer, group } = useGroup();
  return useLoad<Directory>(
    async () => {
      const [people, households] = await Promise.all([
        backend.people(viewer, group.groupId),
        backend.households(viewer, group.groupId),
      ]);
      return { people, households };
    },
    [group.groupId],
    route,
  );
}

export function householdOf(directory: Directory, person: DirectoryPerson): DirectoryHousehold | null {
  return directory.households.find((h) => h.id === person.family_id) ?? null;
}
