import { Stack, useRouter, type Href } from "expo-router";
import { Alert } from "react-native";

import { signOutHere } from "@/auth/signOutHere";
import { useGroup } from "@/member/GroupContext";
import { HELP_URL, openWeb } from "@/shared/openWeb";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

export default function More() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = `/g/${group.groupId}`;
  const here = (path: string) => () => router.push(`${base}/more/${path}` as Href);

  function signOut() {
    Alert.alert("Sign out of two42?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void signOutHere() },
    ]);
  }

  return (
    <>
      <Stack.Screen options={{ title: "More" }} />
      <Screen>
        <RowGroup title={group.name}>
          <Row icon="megaphone" label="Announcements" onPress={() => router.push(`${base}/announcements` as Href)} />
          <Row icon="book" label="Lessons" detail="On the web" onPress={() => openWeb(`${base}/lectures`)} />
          <Row icon="gift" label="Give" detail="On the web" onPress={() => openWeb(`${base}/give`)} />
          <Row icon="info.circle" label="About" detail="On the web" onPress={() => openWeb(`${base}/about`)} />
        </RowGroup>
        {group.isLeader ? (
          <RowGroup title="Leader">
            <Row icon="gearshape" label="Group settings" detail="On the web" onPress={() => openWeb(`${base}/settings`)} />
          </RowGroup>
        ) : null}
        <RowGroup title="You">
          <Row icon="person.crop.circle" label="My profile" onPress={here("profile")} />
          <Row icon="house" label="Household" onPress={here("household")} />
          <Row icon="bell" label="Notifications" onPress={here("notifications")} />
          <Row
            icon="key"
            label="Settings"
            detail="Email and password, on the web"
            onPress={() => openWeb("/settings")}
          />
        </RowGroup>
        {viewer.role === "admin" ? (
          <RowGroup title="Church">
            <Row icon="building.columns" label="Church admin" detail="On the web" onPress={() => openWeb("/admin")} />
          </RowGroup>
        ) : null}
        <RowGroup>
          <Row icon="magnifyingglass" label="Find a group" onPress={() => openWeb("/find-a-group")} />
          <Row icon="questionmark.circle" label="Help" onPress={() => openWeb(HELP_URL)} />
          <Row icon="hand.raised" label="Privacy" onPress={() => openWeb("/privacy")} />
          <Row icon="doc.text" label="Terms" onPress={() => openWeb("/terms")} />
        </RowGroup>
        <RowGroup>
          <Row icon="rectangle.portrait.and.arrow.right" label="Sign out" destructive onPress={signOut} />
        </RowGroup>
      </Screen>
    </>
  );
}
