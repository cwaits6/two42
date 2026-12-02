import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";

/** The member's own profile, address from get_own_email(), and household. */
export function useOwnProfile(route: string) {
  const { viewer } = useGroup();
  return useLoad(
    async () => {
      const own = await backend.ownProfile(viewer);
      if (!own) return null;
      const household = await backend.ownHousehold(viewer, own.profile);
      return { ...own, household };
    },
    [viewer.userId],
    route,
  );
}
