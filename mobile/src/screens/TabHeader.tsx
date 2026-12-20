import { Stack, useRouter } from "expo-router";
import { Pressable, StyleSheet, useWindowDimensions } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { initials } from "@/shared/names";
import { MIN_TARGET } from "@/theme/tokens";
import { useHeaderColors } from "@/theme/useHeaderColors";
import { Avatar } from "@/ui/Avatar";

import { GroupChip } from "./GroupChip";
import { chipMaxWidth } from "./tabHeaderLayout";
import { useToolbarIcon } from "@/ui/Icon";

/** The member's photo, or their initials; it opens the profile menu. */
function ProfileButton() {
  const { viewer } = useGroup();
  const router = useRouter();
  const header = useHeaderColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Profile menu"
      onPress={() => router.push("/profile")}
      style={({ pressed }) => [styles.photo, pressed && { opacity: 0.7 }]}
      testID="profile-button"
    >
      <Avatar
        initials={initials({ first_name: viewer.firstName, preferred_name: viewer.preferredName, last_name: viewer.lastName })}
        size={34}
        color={header.initialsFill}
        textColor={header.initials}
        photo={viewer.avatarUrl}
      />
    </Pressable>
  );
}

/**
 * The header every tab's first screen shares: the group chip at the left with
 * no centre title, and at the right an add button for screens that have
 * something to add, a More menu for screens with quieter actions, then the
 * member's photo. `title` names the screen for the back button and screen readers.
 */
export function TabHeader({
  title,
  all = false,
  add,
  more,
}: {
  title: string;
  all?: boolean;
  add?: { label: string; onPress: () => void };
  more?: { label: string; onPress: () => void }[];
}) {
  const toolbarIcon = useToolbarIcon();
  const { width } = useWindowDimensions();
  const hasMore = !!more && more.length > 0;
  return (
    <>
      <Stack.Screen options={{ title, headerTitle: "" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View hidesSharedBackground>
          <GroupChip all={all} maxWidth={chipMaxWidth(width, Number(!!add) + Number(hasMore))} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button hidden={!add} icon={toolbarIcon("add")} accessibilityLabel={add?.label} onPress={add?.onPress} />
        <Stack.Toolbar.Menu hidden={!hasMore} icon={toolbarIcon("more")} accessibilityLabel="More">
          {(more ?? []).map((item) => (
            <Stack.Toolbar.MenuAction key={item.label} onPress={item.onPress}>
              {item.label}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.View hidesSharedBackground>
          <ProfileButton />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
    </>
  );
}

const styles = StyleSheet.create({
  photo: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
});
