import { useLocalSearchParams } from "expo-router";

import { JoinHousehold } from "@/screens/links/JoinHousehold";
import { Screen } from "@/ui/Screen";

export default function JoinHouseholdScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return (
    <Screen>
      <JoinHousehold token={token} />
    </Screen>
  );
}
