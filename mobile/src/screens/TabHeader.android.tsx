import { Stack, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { useDrawer } from "@/member/drawer";
import { useGroup } from "@/member/GroupContext";
import { initials } from "@/shared/names";
import { useScheme } from "@/theme/useScheme";
import { AddFab } from "@/ui/AddFab";
import { Avatar } from "@/ui/Avatar";
import { Icon } from "@/ui/Icon";
import { showActionSheet } from "@/ui/actionSheet";
import { ANDROID_TARGET, materialRoles } from "@/ui/material";

type Action = { label: string; onPress: () => void };

function MenuButton() {
  const drawer = useDrawer();
  const roles = materialRoles(useScheme().values);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open menu"
      onPress={drawer.open}
      android_ripple={{ color: roles.secondaryContainer, borderless: true, radius: ANDROID_TARGET / 2 }}
      style={styles.button}
      testID="menu-button"
    >
      <Icon name="menu" size={24} tintColor={roles.onSurface} />
    </Pressable>
  );
}

/** The screen's quieter actions, as the choices of a system dialog. */
function MoreButton({ actions }: { actions: Action[] }) {
  const roles = materialRoles(useScheme().values);
  const open = () => {
    const options = [...actions.map((action) => action.label), "Cancel"];
    showActionSheet({ title: "More", options, cancelButtonIndex: actions.length }, (index) => actions[index]?.onPress());
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="More"
      onPress={open}
      android_ripple={{ color: roles.secondaryContainer, borderless: true, radius: ANDROID_TARGET / 2 }}
      style={styles.button}
      testID="more-button"
    >
      <Icon name="more" size={24} tintColor={roles.onSurface} />
    </Pressable>
  );
}

/** The member's photo, or their initials; it opens the profile menu. */
function ProfileButton() {
  const { viewer } = useGroup();
  const router = useRouter();
  const { values } = useScheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Profile menu"
      onPress={() => router.push("/profile")}
      android_ripple={{ color: values.clayTint, borderless: true, radius: ANDROID_TARGET / 2 }}
      style={styles.button}
      testID="profile-button"
    >
      <Avatar
        initials={initials({ first_name: viewer.firstName, preferred_name: viewer.preferredName, last_name: viewer.lastName })}
        size={34}
        color={values.clayTint}
        textColor={values.clayDeep}
        photo={viewer.avatarUrl}
      />
    </Pressable>
  );
}

/**
 * A tab's first screen on Android: a Material top bar with the menu button
 * that opens the drawer, the group's name, or All groups, as the title, and
 * the member's photo, with a More button before it on a screen that has
 * quieter actions; the screen's Add, when it has one, is a floating button.
 * The drawer holds the group switcher the iPhone puts in the header.
 */
export function TabHeader({
  title,
  all = false,
  add,
  more,
}: {
  title: string;
  all?: boolean;
  add?: Action;
  more?: Action[];
}) {
  const { group } = useGroup();
  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerTitle: all ? "All groups" : group.name,
          headerLeft: () => <MenuButton />,
          headerRight: () => (
            <View style={styles.right}>
              {more && more.length > 0 ? <MoreButton actions={more} /> : null}
              <ProfileButton />
            </View>
          ),
        }}
      />
      {add ? <AddFab label={add.label} onPress={add.onPress} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  right: { flexDirection: "row", alignItems: "center" },
  button: { width: ANDROID_TARGET, height: ANDROID_TARGET, alignItems: "center", justifyContent: "center" },
});
