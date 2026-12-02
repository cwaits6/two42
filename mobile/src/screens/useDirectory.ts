import type { DirectoryHousehold, DirectoryPerson, DirectoryRead } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { calendarDate } from "@/shared/directoryDates";
import { useLoad } from "@/shared/useLoad";
import { dayKey } from "@/shared/zone";

export type Directory = DirectoryRead;

/**
 * Everyone RLS lets this member read in the church's directory, with the rosters of their groups, so the
 * "Show people from" choice can cut it the way the web does.
 */
export function useDirectory(route: string) {
  const { viewer, group } = useGroup();
  const { groups } = useMember();
  const groupIds = groups.map((g) => g.groupId);
  return useLoad<Directory>(() => backend.directory(viewer, groupIds), [group.groupId, groupIds.join(",")], route);
}

export function householdOf(directory: Pick<Directory, "households">, person: DirectoryPerson): DirectoryHousehold | null {
  return directory.households.find((h) => h.id === person.family_id) ?? null;
}

/** Midnight of today's date in the church's zone, which the birthday and anniversary lists count from. */
export function churchToday(zone: string, now = new Date()): Date {
  return calendarDate(dayKey(now.toISOString(), zone));
}
