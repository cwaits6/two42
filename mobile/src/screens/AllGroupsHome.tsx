import { Stack, useRouter, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import type { Event, GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { nextLine, readAllGroupsHome } from "@/member/allGroupsHome";
import { activeGroup, backend } from "@/services";
import { dateTile, greeting } from "@/shared/format";
import { groupInitials } from "@/shared/groups";
import { useLoad } from "@/shared/useLoad";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { PressableCard } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AnnouncementCard } from "./AnnouncementCard";
import { eventSummary } from "./EventRow";
import { GroupChip } from "./GroupChip";

function GroupTile({ group }: { group: GroupMembership }) {
  return (
    <View style={[styles.groupTile, { backgroundColor: group.color }]}>
      <Text variant="eyebrow" color={colors.white} maxFontSizeMultiplier={1.2}>
        {groupInitials(group.name)}
      </Text>
    </View>
  );
}

function GroupCard({ group, next, zone, onPress }: { group: GroupMembership; next: Event | null; zone: string; onPress: () => void }) {
  return (
    <PressableCard onPress={onPress} accessibilityHint="Opens the group" testID={`all-groups-card-${group.groupId}`}>
      <AdaptiveRow style={styles.cardRow}>
        <GroupTile group={group} />
        <View style={styles.text}>
          <Text variant="heading">{group.name}</Text>
          {group.isLeader ? (
            <Text variant="caption" color={colors.clayText}>
              Leader
            </Text>
          ) : null}
          <Text variant="callout" color={colors.subtle}>
            {nextLine(next, zone)}
          </Text>
        </View>
        <SymbolView name="chevron.right" size={14} tintColor={colors.muted} />
      </AdaptiveRow>
    </PressableCard>
  );
}

function GroupEventRow({ event, group, zone, onPress }: { event: Event; group: GroupMembership; zone: string; onPress: () => void }) {
  const tile = dateTile(event.start_time, zone);
  const stacked = useStacked();
  return (
    <PressableCard onPress={onPress} style={[styles.eventRow, adaptiveRowStyle(stacked)]} accessibilityHint="Opens the event">
      <View style={styles.dateTile}>
        <Text variant="eyebrow" color={colors.clayText} maxFontSizeMultiplier={1.3}>
          {tile.weekday}
        </Text>
        <Text variant="heading" maxFontSizeMultiplier={1.3}>
          {tile.day}
        </Text>
      </View>
      <View style={styles.text}>
        <Text variant="bodyStrong">{event.title}</Text>
        <Text variant="callout" color={colors.muted}>
          {`${group.name} · ${eventSummary(event, zone)}`}
        </Text>
      </View>
    </PressableCard>
  );
}

/** Home for a member of two or more groups: each group's next event, the week across groups, and the newest announcements. */
export function AllGroupsHome() {
  const { viewer, group: routeGroup } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const base = `/g/${routeGroup.groupId}`;
  const { state, refresh, refreshing, reload } = useLoad(
    () => readAllGroupsHome(backend, viewer, groups),
    [viewer.userId, groups.map((g) => g.groupId).join(",")],
    "/g/[groupId]",
  );
  const data = state.status === "ready" ? state.data : null;
  const zone = viewer.timeZone;
  const name = viewer.preferredName || viewer.firstName;

  async function openGroup(groupId: string) {
    await activeGroup.showAll(false);
    await activeGroup.select(groupId);
    if (groupId !== routeGroup.groupId) router.replace(`/g/${groupId}` as Href);
  }

  return (
    <>
      <Stack.Screen options={{ headerTitle: () => <GroupChip all />, title: "Home" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="largeTitle">{name ? `${greeting()}, ${name}` : greeting()}</Text>
        {state.status === "loading" ? <Loading label="Loading your groups" /> : null}
        {state.status === "failed" ? <Failed what="your groups' activity" reference={state.reference} onRetry={reload} /> : null}
        {data ? (
          <>
            <Text variant="heading" style={styles.sectionTitle}>
              Your groups
            </Text>
            {data.cards.map(({ group, next }) => (
              <GroupCard key={group.groupId} group={group} next={next} zone={zone} onPress={() => void openGroup(group.groupId)} />
            ))}

            <Text variant="heading" style={styles.sectionTitle}>
              This week
            </Text>
            {data.thisWeek.length === 0 ? <Empty message="Nothing on the calendar this week." /> : null}
            {data.thisWeek.map(({ item: event, group }) => (
              <GroupEventRow
                key={`${group.groupId}:${event.id}:${event.start_time}`}
                event={event}
                group={group}
                zone={zone}
                onPress={() =>
                  router.push(
                    `${base}/in/${group.groupId}/event/${event.id}?occurrence=${encodeURIComponent(event.start_time)}` as Href,
                  )
                }
              />
            ))}

            <Text variant="heading" style={styles.sectionTitle}>
              New in your groups
            </Text>
            {data.announcements.length === 0 ? <Empty message="No announcements yet." /> : null}
            {data.announcements.map(({ item: announcement, group }) => (
              <AnnouncementCard
                key={announcement.id}
                announcement={announcement}
                zone={zone}
                groupName={group.name}
                onPress={() => router.push(`${base}/in/${group.groupId}/announcement/${announcement.id}` as Href)}
              />
            ))}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { marginTop: space.sm },
  cardRow: { gap: space.md, alignItems: "center" },
  groupTile: { width: 44, height: 44, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  eventRow: { gap: space.md },
  dateTile: {
    minWidth: 52,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.panel,
    alignItems: "center",
  },
  text: { ...adaptiveText, gap: 2 },
});
