import { useLocalSearchParams } from "expo-router";

import { SetupAccount } from "@/screens/links/SetupAccount";
import { Screen } from "@/ui/Screen";

export default function SetupAccountScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return (
    <Screen>
      {/* A second setup link reuses this screen; a fresh form keeps the first link's result from showing. */}
      <SetupAccount key={token ?? ""} token={token || null} />
    </Screen>
  );
}
