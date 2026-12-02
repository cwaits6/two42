import { Stack, useRouter, type Href } from "expo-router";
import { Linking, StyleSheet } from "react-native";

import { offersAllGroups } from "@/groups/activeGroup";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { AllGroupsHome } from "@/screens/AllGroupsHome";
import { AnnouncementCard } from "@/screens/AnnouncementCard";
import { EventRow } from "@/screens/EventRow";
import { GroupChip } from "@/screens/GroupChip";
import { readHomePrayer } from "@/screens/homePrayer";
import { PrayerCard } from "@/screens/PrayerCard";
import { usePraying } from "@/screens/usePraying";
import { activeGroup, backend } from "@/services";
import { greeting } from "@/shared/format";
import { getJoinState, hasMeeting, joinButtonLabel } from "@/shared/meetings";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { formatEventTime } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function SectionHead({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <AdaptiveRow style={styles.sectionHead}>
      <Text variant="heading" style={styles.sectionTitle}>
        {title}
      </Text>
      {action && onAction ? <Button kind="plain" label={action} onPress={onAction} /> : null}
    </AdaptiveRow>
  );
}

export default function Home() {
  const all = useStore(activeGroup.allGroups);
  const { groups } = useMember();
  return all && offersAllGroups(groups) ? <AllGroupsHome /> : <GroupHome />;
}

function GroupHome() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = `/g/${group.groupId}`;
  const { state, refresh, refreshing, reload, updateData } = useLoad(
    async () => {
      const [events, announcements, prayer] = await Promise.all([
        backend.upcomingEvents(viewer, group.groupId),
        backend.announcements(viewer, group.groupId, 3),
        readHomePrayer(viewer, group.groupId),
      ]);
      return { events, announcements, prayer };
    },
    [group.groupId],
    "/g/[groupId]",
  );
  const data = state.status === "ready" ? state.data : null;
  const prayer = data?.prayer.status === "ready" ? data.prayer.data : [];
  const openPrayer = prayer.filter((r) => !r.is_answered).slice(0, 1);
  const praying = usePraying(viewer, (change) =>
    updateData((home) => (home.prayer.status === "ready" ? { ...home, prayer: { ...home.prayer, data: change(home.prayer.data) } } : home)),
  );

  const now = new Date();
  const thisWeek = (data?.events ?? []).filter((e) => new Date(e.start_time).getTime() < now.getTime() + WEEK_MS).slice(0, 3);
  const live = (data?.events ?? []).find(
    (e) => hasMeeting(e) && getJoinState(now, e.start_time, e.end_time, e.meeting_lead_minutes) === "live",
  );
  const name = viewer.preferredName || viewer.firstName;

  return (
    <>
      <Stack.Screen options={{ headerTitle: () => <GroupChip />, title: "Home" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="largeTitle">{name ? `${greeting()}, ${name}` : greeting()}</Text>
        {state.status === "loading" ? <Loading label="Loading your group" /> : null}
        {state.status === "failed" ? <Failed what="your group" reference={state.reference} onRetry={reload} /> : null}
        {data ? (
          <>
            {live?.meeting_url ? (
              <Card style={styles.live}>
                <Text variant="eyebrow" color={colors.success}>
                  {`LIVE NOW · STARTED ${formatEventTime(live.start_time, viewer.timeZone)}`}
                </Text>
                <Text variant="heading">{live.title}</Text>
                <Button label={joinButtonLabel(live.meeting_url)} onPress={() => Linking.openURL(live.meeting_url!)} />
                {live.meeting_id ? <Text variant="callout">{`Meeting ID ${live.meeting_id}`}</Text> : null}
                {live.meeting_passcode ? <Text variant="callout">{`Passcode ${live.meeting_passcode}`}</Text> : null}
              </Card>
            ) : null}

            <SectionHead title="This week" action="All events" onAction={() => router.navigate(`${base}/calendar` as Href)} />
            {thisWeek.length === 0 ? <Empty message="Nothing on the calendar this week." /> : null}
            {thisWeek.map((event) => (
              <EventRow
                key={`${event.id}:${event.start_time}`}
                event={event}
                zone={viewer.timeZone}
                onPress={() =>
                  router.navigate(
                    `${base}/calendar/${event.id}?occurrence=${encodeURIComponent(event.start_time)}` as Href,
                  )
                }
              />
            ))}

            <SectionHead
              title="New in the group"
              action="All announcements"
              onAction={() => router.push(`${base}/announcements` as Href)}
            />
            {data.announcements.length === 0 ? <Empty message="No announcements yet." /> : null}
            {data.announcements.map((announcement) => (
              <AnnouncementCard
                key={announcement.id}
                announcement={announcement}
                zone={viewer.timeZone}
                onPress={() => router.push(`${base}/announcements/${announcement.id}` as Href)}
              />
            ))}

            <SectionHead title="Prayer" action="All requests" onAction={() => router.navigate(`${base}/prayer` as Href)} />
            {data.prayer.status === "failed" ? (
              <Failed what="prayer requests" reference={data.prayer.reference} onRetry={refresh} />
            ) : openPrayer.length === 0 ? (
              <Empty message="No prayer requests right now." />
            ) : null}
            {openPrayer.map((request) => (
              <PrayerCard
                key={request.id}
                request={request}
                zone={viewer.timeZone}
                busy={praying.busy(request.id)}
                onTogglePraying={() => praying.toggle(request)}
                onPress={() => router.navigate(`${base}/prayer/${request.id}` as Href)}
              />
            ))}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  sectionHead: { justifyContent: "space-between", marginTop: space.sm },
  sectionTitle: adaptiveText,
  live: { borderColor: colors.success, borderWidth: 1 },
});
