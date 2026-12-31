import { Redirect, Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { useCallback, useRef, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, View } from "react-native";

import type { GroupLabelCount } from "@/data/peopleBackend";
import { managesMembers } from "@/data/peopleBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { memberCountText } from "@/shared/labelsCopy";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { AddFab } from "@/ui/AddFab";

import { LabelDot } from "./LabelDot";
import { Notice, type NoticeMessage } from "./Notice";
import { labelSaved } from "./peopleChanges";

const ROUTE = "/g/[groupId]/settings/labels";

/** The group's labels, each with Edit and Delete in its menu, and Add label. */
export function LabelsList() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const allowed = managesMembers(group);
  const { state, reload, refresh, refreshing, updateData } = useLoad(() => backend.groupLabels(viewer, group.groupId), [group.groupId], ROUTE);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const saved = labelSaved.take();
      if (saved) setNotice({ ok: true, message: saved });
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const base = `/g/${group.groupId}/group/settings/label`;
  const add = () => router.push(base as Href);
  const edit = (label: GroupLabelCount) => router.push({ pathname: base, params: { id: label.id } } as Href);

  function remove(label: GroupLabelCount) {
    Alert.alert(`Delete ${label.name}?`, `It will be removed from ${memberCountText(label.members)}.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete label",
        style: "destructive",
        onPress: async () => {
          setDeleting(label.id);
          setNotice(null);
          const result = await backend
            .deleteLabel(viewer, group.groupId, label.id)
            .catch(() => ({ ok: false as const, message: "Couldn't delete the label. Try again." }));
          setDeleting(null);
          setNotice(result.ok ? { ok: true, message: "Label deleted." } : { ok: false, message: result.message });
          if (result.ok) {
            updateData((held) => held.filter((l) => l.id !== label.id));
            refresh();
          }
        },
      },
    ]);
  }

  function openMenu(label: GroupLabelCount) {
    showActionSheet(
      { title: label.name, options: ["Edit", "Delete", "Cancel"], cancelButtonIndex: 2, destructiveButtonIndex: 1 },
      (chosen) => {
        if (chosen === 0) edit(label);
        else if (chosen === 1) remove(label);
      },
    );
  }

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const labels = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: "Labels" }} />
      {Platform.OS === "android" ? (
        <AddFab label="Add label" onPress={add} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add label" onPress={add} />
        </Stack.Toolbar>
      )}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          {`Ways to filter the members of ${group.name}: Men, Women, Tuesday table.`}
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading rows={2} label="Loading labels" /> : null}
        {state.status === "failed" ? <Failed what="labels" reference={state.reference} onRetry={reload} /> : null}
        {labels && labels.length === 0 ? (
          <Empty message="No labels yet. Add one, then apply it to members in the Directory." action={{ label: "Add label", onPress: add }} />
        ) : null}
        {labels && labels.length > 0 ? (
          <RowGroup>
            {labels.map((label) => (
              <View key={label.id}>
                <Row
                  label={label.name}
                  detail={memberCountText(label.members)}
                  leading={<LabelDot color={label.color} />}
                  disabled={deleting !== null}
                  onPress={() => openMenu(label)}
                  accessibilityHint="Opens Edit and Delete"
                  testID={`label-${label.id}`}
                  trailing={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Actions for ${label.name}`}
                      disabled={deleting !== null}
                      onPress={() => openMenu(label)}
                      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                      testID={`label-menu-${label.id}`}
                    >
                      <Icon name="more" size={20} tintColor={colors.clayText} />
                    </Pressable>
                  }
                />
              </View>
            ))}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center", marginRight: -space.sm },
  pressed: { opacity: 0.6 },
});
