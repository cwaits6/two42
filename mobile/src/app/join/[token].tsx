import { useLocalSearchParams } from "expo-router";

import { JoinGroup } from "@/screens/links/JoinGroup";
import { Screen } from "@/ui/Screen";

export default function JoinGroupScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return (
    <Screen>
      <JoinGroup token={token} />
    </Screen>
  );
}
