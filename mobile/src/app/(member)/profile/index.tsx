import Constants from "expo-constants";
import { Stack, useRouter, type Href } from "expo-router";
import { Alert } from "react-native";

import { needsSignOutPage, signOutNow } from "@/auth/signOutHere";
import { useViewer } from "@/member/MemberContext";
import { waitingDetail } from "@/screens/churchAdmin/sections";
import { useRequestsWaiting } from "@/screens/churchAdmin/useRequestsWaiting";
import { HELP_URL, openWeb } from "@/shared/openWeb";
import { colors } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import {  } from "@/ui/Icon";

export default function ProfileMenu() {
  const viewer = useViewer();
  const router = useRouter();
  const here = (path: string) => () => router.push(`/profile/${path}` as Href);
  const version = Constants.expoConfig?.version;
  const waiting = useRequestsWaiting(viewer);

  async function signOut() {
    if (await needsSignOutPage()) return router.push("/profile/sign-out");
    Alert.alert("Sign out of two42?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void signOutNow() },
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
          <Row icon="person" label="My profile" onPress={here("my-profile")} />
          <Row icon="home" label="Household" onPress={here("household")} />
          <Row icon="bell" label="Notifications" onPress={here("notifications")} />
          <Row icon="key" label="Settings" detail="Email, password and your data" onPress={here("settings")} />
        </RowGroup>
        {viewer.role === "admin" ? (
          <RowGroup title="Church">
            <Row
              icon="church"
              label="Church admin"
              count={waitingDetail(waiting)}
              onPress={here("admin")}
              testID="profile-church-admin"
            />
          </RowGroup>
        ) : null}
        <RowGroup>
          <Row icon="search" label="Find a group" onPress={here("find-a-group")} />
        </RowGroup>
        <RowGroup>
          <Row icon="help" label="Help" onPress={() => openWeb(HELP_URL)} />
          <Row icon="handRaised" label="Privacy" onPress={() => openWeb("/privacy")} />
          <Row icon="document" label="Terms" onPress={() => openWeb("/terms")} />
          <Row icon="info" label="Open source licenses" onPress={here("licenses")} testID="profile-licenses" />
        </RowGroup>
        <RowGroup>
          <Row icon="signOut" label="Sign out" destructive onPress={() => void signOut()} testID="profile-sign-out" />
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
