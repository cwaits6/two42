import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";

import { useGroup } from "@/member/GroupContext";
import { servingListNotice } from "@/screens/serving/teamNotices";
import { TeamSchedule } from "@/screens/serving/TeamSchedule";
import { Screen } from "@/ui/Screen";

export default function ServingTeam() {
  const { teamId, fallback } = useLocalSearchParams<{ teamId: string; fallback?: string }>();
  const { group } = useGroup();
  const router = useRouter();
  const [pulls, setPulls] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: "Serving" }} />
      <Screen onRefresh={() => setPulls((n) => n + 1)} refreshing={refreshing}>
        <TeamSchedule
          teamId={teamId}
          reread={pulls}
          onRefreshing={setRefreshing}
          closes={fallback === "serving"}
          onClosed={(notice) => {
            if (notice) servingListNotice.leave(notice);
            router.replace(`/g/${group.groupId}/group/serving` as Href);
          }}
        />
      </Screen>
    </>
  );
}
