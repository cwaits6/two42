import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";

import type { ConversationRow } from "@/data/messages/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { radius, READABLE_WIDTH, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Icon } from "@/ui/Icon";
import { MATERIAL_ITEM } from "@/ui/material";
import { Text } from "@/ui/Text";

import { rowLabel, rowSubtitle, rowTime, unreadBadge } from "./listRows";
import { messagesChanged } from "./messagesState";
import { FailedNotice, LoadingRing, Notice, useMaterial } from "./parts.android";
import { nameInitials } from "./people";
import { useMessagesSetup } from "./useMessagesSetup";

const ROUTE = "/g/[groupId]/messages";
/** A Material list item with two lines of text under its title. */
const ROW_HEIGHT = 72;

/** Every direct message and chat the member is in, from all their groups, newest first. */
export function MessagesList() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { values } = useMaterial();
  const [opened, setOpened] = useState(false);
  useFocusEffect(useCallback(() => setOpened(true), []));
  const setup = useMessagesSetup(viewer, opened);
  const ready = setup.state.status === "ready";
  const { state, reload, refresh, refreshing } = useLoad(
    () => (ready ? backend.conversations(viewer) : Promise.resolve(null)),
    [viewer.userId, ready],
    ROUTE,
  );

  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  });
  useEffect(() => messagesChanged.subscribe(() => latestRefresh.current()), []);
  // A conversation read or started on another screen changes its row here.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) latestRefresh.current();
      seen.current = true;
    }, []),
  );

  const base = `/g/${group.groupId}/messages`;
  const rows = state.status === "ready" ? state.data : null;
  const now = new Date();

  return (
    <FlatList
      style={[styles.page, { backgroundColor: values.paper }]}
      contentContainerStyle={styles.content}
      data={rows ?? []}
      keyExtractor={(row) => row.id}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[values.clay]} progressBackgroundColor={values.card} />
      }
      ListHeaderComponent={
        <View style={styles.head}>
          {setup.state.status === "failed" ? (
            <Notice
              tone="failed"
              message={setup.state.message}
              action={{ label: "Try again", onPress: setup.retry }}
              testID="messages-setup-failed"
            />
          ) : null}
          {setup.state.status === "loading" || (ready && state.status === "loading") ? (
            <LoadingRing label="Loading your messages" />
          ) : null}
          {ready && state.status === "failed" ? (
            <FailedNotice what="your messages" reference={state.reference} onRetry={reload} />
          ) : null}
          {/* The floating New message button is on the page, so the empty list needs no second one. */}
          {rows && rows.length === 0 ? <Notice message="No messages yet." testID="messages-empty" /> : null}
        </View>
      }
      renderItem={({ item }) => (
        <ConversationListRow
          row={item}
          zone={viewer.timeZone}
          now={now}
          onPress={() => router.push(`${base}/${item.id}` as Href)}
        />
      )}
    />
  );
}

function ConversationListRow({ row, zone, now, onPress }: { row: ConversationRow; zone: string; now: Date; onPress: () => void }) {
  const { values, roles } = useMaterial();
  const subtitle = rowSubtitle(row);
  const badge = unreadBadge(row.unread);
  const only = row.kind === "direct" ? row.people[0] : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rowLabel(row, zone, now)}
      onPress={onPress}
      android_ripple={{ color: roles.secondaryContainer }}
      style={styles.row}
      testID={`messages-row-${row.id}`}
    >
      {only ? (
        <Avatar initials={nameInitials(only.name)} size={48} color={values.clayTint} textColor={values.clayDeep} photo={only.photo} />
      ) : (
        <View style={[styles.chatIcon, { backgroundColor: roles.secondaryContainer }]}>
          <Icon name="peopleThree" size={24} tintColor={roles.onSecondaryContainer} />
        </View>
      )}
      <View style={styles.text}>
        <View style={styles.top}>
          <Text variant="bodyStrong" color={roles.onSurface} numberOfLines={1} style={styles.title}>
            {row.title}
          </Text>
          <Text variant="caption" color={roles.onSurfaceVariant}>
            {rowTime(row.at, zone, now)}
          </Text>
        </View>
        <View style={styles.top}>
          <Text variant="callout" color={row.unread > 0 ? roles.onSurface : values.subtle} numberOfLines={2} style={styles.title}>
            {subtitle ?? ""}
          </Text>
          {badge ? (
            <View style={[styles.badge, { backgroundColor: roles.primaryContainer }]}>
              <Text variant="caption" color={roles.onPrimaryContainer} maxFontSizeMultiplier={1.4}>
                {badge}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // The floating New message button covers the bottom right; the last row scrolls clear of it.
  content: { paddingTop: space.sm, paddingBottom: MATERIAL_ITEM + space.lg + space.xl, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  head: { gap: space.lg, paddingHorizontal: space.lg },
  row: {
    minHeight: ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  chatIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, gap: 2 },
  top: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { flex: 1 },
  badge: { minWidth: 24, paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, alignItems: "center" },
});
