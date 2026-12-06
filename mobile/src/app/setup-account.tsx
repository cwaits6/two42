import { useLocalSearchParams } from "expo-router";

import { SetupAccount } from "@/screens/links/SetupAccount";
import { Screen } from "@/ui/Screen";

export default function SetupAccountScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return (
    <Screen>
      <SetupAccount token={token || null} />
    </Screen>
  );
}
