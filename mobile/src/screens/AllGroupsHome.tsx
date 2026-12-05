import { useRouter, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import type { Event, GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { countsLine, nextLine, readAllGroupsHome, type GroupCounts } from "@/member/allGroupsHome";
import { activeGroup, backend } from "@/services";
import { greeting } from "@/shared/format";
import { groupInitials } from "@/shared/groups";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { PressableCard } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AnnouncementCard } from "./AnnouncementCard";
import { EventRow } from "./EventRow";
import { TabHeader } from "./TabHeader";

function GroupTile({ group }: { group: GroupMembership }) {
  return (
    <View style={[styles.groupTile, { backgroundColor: group.color }]}>
      <Text variant="eyebrow" color={colors.white} maxFontSizeMultiplier={1.2}>
        {groupInitials(group.name)}
      </Text>
    </View>
  );
}

function GroupCard({
  group,
  next,
  counts,
  zone,
  onPress,
}: {
  group: GroupMembership;
  next: Event | null;
  counts: GroupCounts | null;
  zone: string;
  onPress: () => void;
}) {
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
          {counts ? (
            <Text variant="callout" color={colors.muted}>
              {countsLine(counts)}
            </Text>
          ) : null}
        </View>
        <SymbolView name="chevron.right" size={14} tintColor={colors.muted} />
      </AdaptiveRow>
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
    [viewer.userId, groups.map((g) => [g.groupId, g.name, g.color, g.isLeader].join(":")).join(",")],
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
      <TabHeader title="Home" all />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="largeTitle">{name ? `${greeting()}, ${name}` : greeting()}</Text>
        {state.status === "loading" ? <Loading label="Loading your groups" /> : null}
        {state.status === "failed" ? <Failed what="your groups' activity" reference={state.reference} onRetry={reload} /> : null}
        {data ? (
          <>
            <AdaptiveRow style={styles.sectionHead}>
              <Text variant="heading" style={styles.sectionHeadTitle}>
                Your groups
              </Text>
              {data.discoveryOn ? (
                <Button
                  kind="plain"
                  label="Find a group"
                  accessibilityHint="Opens Find a group on the web"
                  onPress={() => void openWeb("/find-a-group")}
                  testID="all-groups-find"
                />
              ) : null}
            </AdaptiveRow>
            {data.cards.map(({ group, next, counts }) => (
              <GroupCard
                key={group.groupId}
                group={group}
                next={next}
                counts={counts}
                zone={zone}
                onPress={() => void openGroup(group.groupId)}
              />
            ))}

            <Text variant="heading" style={styles.sectionTitle}>
              This week
            </Text>
            {data.thisWeek.length === 0 ? <Empty message="Nothing on the calendar this week." /> : null}
            {data.thisWeek.map(({ item: event, group }) => (
              <EventRow
                key={`${group.groupId}:${event.id}:${event.start_time}`}
                event={event}
                groupName={group.name}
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
  sectionHead: { justifyContent: "space-between", marginTop: space.sm },
  sectionHeadTitle: adaptiveText,
  cardRow: { gap: space.md, alignItems: "center" },
  groupTile: { width: 44, height: 44, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  text: { ...adaptiveText, gap: 2 },
});
