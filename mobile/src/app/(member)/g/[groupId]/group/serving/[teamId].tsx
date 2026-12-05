import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { TeamSchedule } from "@/screens/serving/TeamSchedule";
import { Screen } from "@/ui/Screen";

export default function ServingTeam() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const [pulls, setPulls] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: "Serving" }} />
      <Screen onRefresh={() => setPulls((n) => n + 1)} refreshing={refreshing}>
        <TeamSchedule teamId={teamId} reread={pulls} onRefreshing={setRefreshing} />
      </Screen>
    </>
  );
}
