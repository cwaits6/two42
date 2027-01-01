import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import type { ChurchGroupRow } from "@/data/churchAdminGroups";
import { useViewer } from "@/member/MemberContext";
import { groupNotice } from "@/screens/groups/groupNotice";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { AddFab } from "@/ui/AddFab";

import { AdminOnly } from "./AdminOnly";
import { GroupDetail, groupHref, leadersHref } from "./GroupDetail";

const ROUTE = "/profile/admin/groups";
export const ADD_GROUP_ROUTE = "/profile/admin/groups/add";

/** The web's line for a group's leaders; null when it has none, which shows as No leader. */
export function leadersLine(names: string[]): string | null {
  if (names.length === 0) return null;
  return `${names.length === 1 ? "Leader" : "Leaders"}: ${names.join(", ")}`;
}

export const membersLine = (count: number) => `${count} member${count !== 1 ? "s" : ""}`;

function GroupLine({
  group,
  selected,
  onOpen,
  onMenu,
}: {
  group: ChurchGroupRow;
  selected: boolean;
  onOpen: () => void;
  onMenu: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const leaders = leadersLine(group.leaderNames);
  const members = membersLine(group.memberCount);
  return (
    <AdaptiveRow style={[styles.row, selected && styles.selected]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[group.name, group.description, leaders ?? "No leader", members].filter(Boolean).join(", ")}
        accessibilityState={{ selected }}
        accessibilityHint="Touch and hold for more actions"
        onPress={onOpen}
        onLongPress={onMenu}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
        testID={`admin-group-${group.id}`}
      >
        <View style={styles.text}>
          <Text variant="bodyStrong">{group.name}</Text>
          {group.description ? (
            <Text variant="callout" color={colors.subtle}>
              {group.description}
            </Text>
          ) : null}
          {leaders ? (
            <Text variant="callout">{leaders}</Text>
          ) : (
            <Text variant="callout" color={colors.danger}>
              No leader
            </Text>
          )}
          <Text variant="caption" color={colors.muted}>
            {members}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More actions for ${group.name}`}
        onPress={onMenu}
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        testID={`admin-group-menu-${group.id}`}
      >
        <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
      </Pressable>
    </AdaptiveRow>
  );
}

function List() {
  const toolbarIcon = useToolbarIcon();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchGroups(viewer), [viewer.userId], ROUTE);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [pulls, setPulls] = useState(0);
  const selection = useSelection<string>((id) => groupHref(id));

  // Leaders named on a pushed page, and a group added in the modal, show once the list is back in front.
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) {
        const left = groupNotice.take();
        if (left) setNotice({ ok: !left.failed, message: left.text });
        again.current();
        setPulls((n) => n + 1);
      }
      shown.current = true;
    }, []),
  );

  function openMenu(group: ChurchGroupRow) {
    showActionSheet(
      { title: group.name, options: ["Manage leaders", "Cancel"], cancelButtonIndex: 1 },
      (index) => {
        if (index === 0) router.push(leadersHref(group.id));
      },
    );
  }

  const groups = state.status === "ready" ? state.data : null;
  const list = groups ? (
    groups.length === 0 ? (
      <Empty message="No groups yet." />
    ) : (
      <RowGroup>
        {groups.map((group) => (
          <GroupLine
            key={group.id}
            group={group}
            selected={selection.selected === group.id}
            onOpen={() => selection.open(group.id)}
            onMenu={() => openMenu(group)}
          />
        ))}
      </RowGroup>
    )
  ) : null;

  return (
    <>
      <Stack.Screen options={{ title: "Groups" }} />
      {Platform.OS === "android" ? (
        <AddFab label="Add group" onPress={() => router.push(ADD_GROUP_ROUTE as Href)} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add group" onPress={() => router.push(ADD_GROUP_ROUTE as Href)} />
        </Stack.Toolbar>
      )}
      <Screen
        onRefresh={() => {
          refresh();
          setPulls((n) => n + 1);
        }}
        refreshing={refreshing}
        wide={selection.wide}
      >
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading groups" /> : null}
        {state.status === "failed" ? <Failed what="the groups" reference={state.reference} onRetry={reload} /> : null}
        {list ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a group to see its members."
            list={list}
            detail={
              selection.selected ? (
                <DetailPane>
                  <GroupDetail key={selection.selected} groupId={selection.selected} reread={pulls} />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Every group in the church, with its leaders and the way to change them. */
export function Groups() {
  return (
    <AdminOnly>
      <List />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET + 8,
      alignItems: "center",
      gap: space.sm,
      paddingLeft: space.lg,
      paddingRight: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    selected: { backgroundColor: colors.panel },
    open: { ...adaptiveText, minHeight: MIN_TARGET, justifyContent: "center", paddingVertical: space.md },
    text: { gap: 2 },
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
  }),
);
