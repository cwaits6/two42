import { Stack, useLocalSearchParams } from "expo-router";

import { HouseholdDetail } from "@/screens/PersonDetail";
import { useDirectory } from "@/screens/useDirectory";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function HouseholdScreen() {
  const { householdId } = useLocalSearchParams<{ householdId: string }>();
  const { state, reload } = useDirectory("/g/[groupId]/directory/household/[id]");
  const household = state.status === "ready" ? state.data.households.find((h) => h.id === householdId) : undefined;
  return (
    <>
      <Stack.Screen options={{ title: "Household", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading the household" /> : null}
        {state.status === "failed" ? <Failed what="the household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household ? <Empty message="This household isn’t in the group’s directory." /> : null}
        {household ? <HouseholdDetail household={household} /> : null}
      </Screen>
    </>
  );
}
