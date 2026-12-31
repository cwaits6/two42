import { Redirect, useRouter, type Href } from "expo-router";

import { signOutHere } from "@/auth/signOutHere";
import { useMember } from "@/member/MemberContext";
import { HELP_URL, openWeb } from "@/shared/openWeb";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import {  } from "@/ui/Icon";

export default function Pending() {
  const colors = useColors();
  const { viewer, reload } = useMember();
  const router = useRouter();
  if (viewer && viewer.role !== "pending") return <Redirect href="/" />;
  return (
    <Screen onRefresh={reload}>
      <Text variant="body" color={colors.subtle}>
        A church admin reviews your account. Once you are approved, your groups appear here.
      </Text>
      <RowGroup title="While you wait">
        <Row icon="person" label="My profile" onPress={() => router.push("/pending-profile" as Href)} />
        <Row icon="help" label="Help" onPress={() => openWeb(HELP_URL)} />
        <Row icon="signOut" label="Sign out" destructive onPress={() => void signOutHere()} />
      </RowGroup>
      <Button kind="secondary" label="Check again" onPress={reload} />
    </Screen>
  );
}
