import type { Viewer } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { useLoad } from "@/shared/useLoad";
import type { ProfileRecords } from "@/shared/recordsTypes";

async function readOwnProfile(viewer: Viewer, records: boolean) {
  const [own, ownRecords] = await Promise.all([
    backend.ownProfile(viewer),
    records ? backend.ownProfileRecords(viewer) : Promise.resolve<ProfileRecords | null>(null),
  ]);
  if (!own) return null;
  const household = await backend.ownHousehold(viewer, own.profile);
  return { ...own, household, records: ownRecords };
}

/**
 * The member's own profile, address from get_own_email(), and household, and with `records` which
 * of their details the church's records lock. Read each time, for the forms that change them.
 */
export function useOwnProfile(route: string, { records = false }: { records?: boolean } = {}) {
  const viewer = useViewer();
  return useLoad(() => readOwnProfile(viewer, records), [viewer.userId, records], route);
}

/** The same for the pages that only show it. */
export function useOwnProfilePage(route: string) {
  const viewer = useViewer();
  return useKeptLoad("ownProfile", () => readOwnProfile(viewer, false), [viewer.userId], route);
}
