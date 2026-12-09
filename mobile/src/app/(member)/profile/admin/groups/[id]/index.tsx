import { Stack, useLocalSearchParams } from "expo-router";

import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { GroupDetail } from "@/screens/churchAdmin/GroupDetail";
import { Screen } from "@/ui/Screen";

export default function AdminGroup() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <AdminOnly>
      <Stack.Screen options={{ title: "Group" }} />
      <Screen>
        <GroupDetail groupId={id} />
      </Screen>
    </AdminOnly>
  );
}
