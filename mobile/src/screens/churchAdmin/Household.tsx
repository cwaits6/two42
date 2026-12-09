import { Stack } from "expo-router";

import { Screen } from "@/ui/Screen";

import { AdminOnly } from "./AdminOnly";
import { HouseholdDetail } from "./HouseholdDetail";

/** A household on its own screen, opened from the list on a narrow window. */
export function Household({ householdId }: { householdId: string }) {
  return (
    <AdminOnly>
      <Stack.Screen options={{ title: "Household" }} />
      <Screen>
        <HouseholdDetail householdId={householdId} />
      </Screen>
    </AdminOnly>
  );
}
