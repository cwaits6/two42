import { Stack, useLocalSearchParams } from "expo-router";

import { PersonDetail } from "@/screens/PersonDetail";
import { householdOf, useDirectory } from "@/screens/useDirectory";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function PersonScreen() {
  const { personId } = useLocalSearchParams<{ personId: string }>();
  const { state, reload } = useDirectory("/g/[groupId]/directory/person/[id]");
  const directory = state.status === "ready" ? state.data : null;
  const person = directory?.people.find((p) => p.id === personId);
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading their details" /> : null}
        {state.status === "failed" ? <Failed what="their details" reference={state.reference} onRetry={reload} /> : null}
        {directory && !person ? <Empty message="This person isn’t in the group’s directory." /> : null}
        {directory && person ? <PersonDetail person={person} household={householdOf(directory, person)} /> : null}
      </Screen>
    </>
  );
}
