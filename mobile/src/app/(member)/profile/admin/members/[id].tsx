import { Stack, useLocalSearchParams } from "expo-router";

import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { MemberDetail } from "@/screens/churchAdmin/MemberDetail";
import { Screen } from "@/ui/Screen";

export default function Member() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <AdminOnly>
      <Stack.Screen options={{ title: "Member" }} />
      <Screen hasFields={false}>
        <MemberDetail memberId={id} />
      </Screen>
    </AdminOnly>
  );
}
