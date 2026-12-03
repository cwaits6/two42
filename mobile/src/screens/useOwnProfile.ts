import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import type { ProfileRecords } from "@/shared/recordsTypes";

/**
 * The member's own profile, address from get_own_email(), and household, and
 * with `records` which of their details the church's records lock.
 */
export function useOwnProfile(route: string, { records = false }: { records?: boolean } = {}) {
  const { viewer } = useGroup();
  return useLoad(
    async () => {
      const [own, ownRecords] = await Promise.all([
        backend.ownProfile(viewer),
        records ? backend.ownProfileRecords(viewer) : Promise.resolve<ProfileRecords | null>(null),
      ]);
      if (!own) return null;
      const household = await backend.ownHousehold(viewer, own.profile);
      return { ...own, household, records: ownRecords };
    },
    [viewer.userId, records],
    route,
  );
}
