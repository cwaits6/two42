import { Redirect, useRouter } from "expo-router";

import { signOutHere } from "@/auth/signOutHere";
import { useMember } from "@/member/MemberContext";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function NoGroup() {
  const colors = useColors();
  const { groups, reload } = useMember();
  const router = useRouter();
  if (groups.length > 0) return <Redirect href="/" />;
  return (
    <Screen onRefresh={reload}>
      <Card>
        <Text variant="title">You are not in a group yet</Text>
        <Text variant="body" color={colors.subtle}>
          Find a group, or ask a leader to add you.
        </Text>
        <Button label="Find a group" onPress={() => router.push("/find-a-group")} />
      </Card>
      <Button kind="plain" label="Sign out" onPress={() => void signOutHere()} />
    </Screen>
  );
}
