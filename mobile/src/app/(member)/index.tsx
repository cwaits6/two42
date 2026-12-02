import { Redirect, type Href } from "expo-router";
import { useEffect, useState } from "react";

import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";

/** Opens the member's active group, or says why there is none. */
export default function Landing() {
  const { viewer, groups } = useMember();
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    void activeGroup.resolve(groups.map((g) => g.groupId)).then(setGroupId);
  }, [groups]);

  if (!viewer || viewer.role === "pending") return <Redirect href="/pending" />;
  if (groups.length === 0) return <Redirect href="/no-group" />;
  if (groupId === undefined) return null;
  return <Redirect href={(groupId ? `/g/${groupId}` : "/no-group") as Href} />;
}
