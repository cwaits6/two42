import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";

import type { ConversationRow } from "@/data/messages/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { colors, MIN_TARGET, radius, READABLE_WIDTH, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Icon } from "@/ui/Icon";
import { pageStyles } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { BackupFlow } from "./backup/BackupFlow";
import { AbovePage } from "./backup/Page";
import { useBackupPrompt } from "./backup/useBackupPrompt";
import { rowLabel, rowSubtitle, rowTime, unreadBadge } from "./listRows";
import { restoreAsked } from "./lock/lockState";
import { MessagesNotice, PasscodeWarning, useMessagesNotices } from "./lock/MessagesNotices";
import { messagesChanged, useMessagesOpened } from "./messagesState";
import { nameInitials } from "./people";
import { useMessagesSetup } from "./useMessagesSetup";

const ROUTE = "/g/[groupId]/messages";
const restoreStarted = () => restoreAsked.set(null);

/** Every direct message and chat the member is in, from all their groups, newest first. */
export function MessagesList() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const setup = useMessagesSetup(viewer, useMessagesOpened(viewer));
  const { notices, dismiss } = useMessagesNotices(viewer);
  const wanted = useStore(restoreAsked) === viewer.userId;
  const backup = useBackupPrompt(viewer, setup.state.status === "ready");
  // The list waits for a restore, so conversations aren't read before their history is back.
  const ready = setup.state.status === "ready" && backup.prompt === "none";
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
  const startNew = () => router.push(`${base}/new` as Href);
  const rows = state.status === "ready" ? state.data : null;
  const now = new Date();

  if (backup.prompt !== "none" && backup.prompt !== "checking") {
    return (
      <AbovePage.Provider value={<MessagesNotice notice={notices.notice} />}>
        <BackupFlow
          key={backup.prompt}
          viewer={viewer}
          prompt={backup.prompt}
          onDone={backup.done}
          onHold={backup.hold}
          startRestore={wanted}
          onRestoreStarted={restoreStarted}
        />
      </AbovePage.Provider>
    );
  }

  return (
    <FlatList
      style={pageStyles.page}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      data={rows ?? []}
      keyExtractor={(row) => row.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.clay} />}
      ListHeaderComponent={
        <View style={styles.head}>
          <MessagesNotice notice={notices.notice} />
          <PasscodeWarning warning={notices.warning} onDismiss={dismiss} />
          {setup.state.status === "failed" ? (
            <Card style={styles.failed}>
              <Text variant="bodyStrong" color={colors.danger} style={styles.center} accessibilityRole="alert">
                {setup.state.message}
              </Text>
              <Button kind="secondary" label="Try again" onPress={setup.retry} />
            </Card>
          ) : null}
          {setup.state.status === "loading" || (setup.state.status === "ready" && backup.prompt === "checking") || (ready && state.status === "loading") ? (
            <Loading label="Loading your messages" />
          ) : null}
          {ready && state.status === "failed" ? (
            <Failed what="your messages" reference={state.reference} onRetry={reload} />
          ) : null}
          {rows && rows.length === 0 ? (
            <Empty message="No messages yet." action={{ label: "New message", onPress: startNew }} />
          ) : null}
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
  const subtitle = rowSubtitle(row);
  const badge = unreadBadge(row.unread);
  const only = row.kind === "direct" ? row.people[0] : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rowLabel(row, zone, now)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`messages-row-${row.id}`}
    >
      {only ? (
        <Avatar initials={nameInitials(only.name)} size={48} photo={only.photo} />
      ) : (
        <View style={styles.chatIcon}>
          <Icon name="peopleThree" size={24} tintColor={colors.clayDeep} />
        </View>
      )}
      <View style={styles.text}>
        <View style={styles.top}>
          <Text variant="bodyStrong" numberOfLines={1} style={styles.title}>
            {row.title}
          </Text>
          <Text variant="caption" color={colors.muted}>
            {rowTime(row.at, zone, now)}
          </Text>
        </View>
        <View style={styles.top}>
          <Text variant="callout" color={row.unread > 0 ? colors.espresso : colors.subtle} numberOfLines={2} style={styles.title}>
            {subtitle ?? ""}
          </Text>
          {badge ? (
            <View style={styles.badge}>
              <Text variant="caption" color={colors.white} maxFontSizeMultiplier={1.4}>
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
  content: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xxl * 2, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  head: { gap: space.lg },
  failed: { alignItems: "center", gap: space.md, paddingVertical: space.xl, borderColor: colors.dangerTint },
  center: { textAlign: "center" },
  row: {
    minHeight: MIN_TARGET + 20,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  pressed: { opacity: 0.7 },
  chatIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.clayTint },
  text: { flex: 1, gap: 2 },
  top: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { flex: 1 },
  badge: {
    minWidth: 24,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.clay,
    alignItems: "center",
  },
});
