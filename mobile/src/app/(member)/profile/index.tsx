import Constants from "expo-constants";
import { Stack, useRouter, type Href } from "expo-router";
import { Alert } from "react-native";

import { signOutHere } from "@/auth/signOutHere";
import { useViewer } from "@/member/MemberContext";
import { waitingDetail } from "@/screens/churchAdmin/sections";
import { useRequestsWaiting } from "@/screens/churchAdmin/useRequestsWaiting";
import { HELP_URL, openWeb } from "@/shared/openWeb";
import { colors } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function ProfileMenu() {
  const viewer = useViewer();
  const router = useRouter();
  const here = (path: string) => () => router.push(`/profile/${path}` as Href);
  const version = Constants.expoConfig?.version;
  const waiting = useRequestsWaiting(viewer);

  function signOut() {
    Alert.alert("Sign out of two42?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void signOutHere() },
    ]);
  }

  return (
    <>
      <Stack.Screen options={{ title: "Profile" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <RowGroup>
          <Row icon="person.crop.circle" label="My profile" onPress={here("my-profile")} />
          <Row icon="house" label="Household" onPress={here("household")} />
          <Row icon="bell" label="Notifications" onPress={here("notifications")} />
          <Row icon="key" label="Settings" detail="Email, password and your data" onPress={here("settings")} />
        </RowGroup>
        {viewer.role === "admin" ? (
          <RowGroup title="Church">
            <Row
              icon="building.columns"
              label="Church admin"
              detail={waitingDetail(waiting)}
              onPress={here("admin")}
              testID="profile-church-admin"
            />
          </RowGroup>
        ) : null}
        <RowGroup>
          <Row icon="magnifyingglass" label="Find a group" onPress={here("find-a-group")} />
        </RowGroup>
        <RowGroup>
          <Row icon="questionmark.circle" label="Help" onPress={() => openWeb(HELP_URL)} />
          <Row icon="hand.raised" label="Privacy" onPress={() => openWeb("/privacy")} />
          <Row icon="doc.text" label="Terms" onPress={() => openWeb("/terms")} />
        </RowGroup>
        <RowGroup>
          <Row icon="rectangle.portrait.and.arrow.right" label="Sign out" destructive onPress={signOut} />
        </RowGroup>
        {version ? (
          <Text variant="caption" color={colors.muted} style={{ textAlign: "center" }}>
            {`Version ${version}`}
          </Text>
        ) : null}
      </Screen>
    </>
  );
}
