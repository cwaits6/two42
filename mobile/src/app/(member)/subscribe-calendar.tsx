import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, View } from "react-native";

import { API_URL } from "@/config";
import { offersAllGroups } from "@/groups/activeGroup";
import { logWarn } from "@/log";
import { useMember, useViewer } from "@/member/MemberContext";
import { createLinkTokens, eventWebcal, feedWebcal } from "@/screens/calendar/subscribeLinks";
import { backend } from "@/services";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";
import {  } from "@/ui/Icon";

const tokens = createLinkTokens(() => backend.calendarLinkToken());

type Choice = { id: string; link: (token: string) => string };
type Progress = { status: "idle" } | { status: "preparing"; choice: Choice } | { status: "failed"; choice: Choice; message: string };

/** Subscribe from the phone's Calendar app: every group, one group, or the event the sheet was opened from. */
export default function SubscribeCalendar() {
  const { eventId, eventTitle } = useLocalSearchParams<{ eventId?: string; eventTitle?: string }>();
  const { groups } = useMember();
  const viewer = useViewer();
  const router = useRouter();
  const [progress, setProgress] = useState<Progress>({ status: "idle" });
  const busy = progress.status === "preparing";
  // The sheet can be swiped away while its link is prepared; nothing may open or go back after that.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  async function subscribe(choice: Choice) {
    if (busy) return;
    setProgress({ status: "preparing", choice });
    const result = await tokens.get(viewer.userId, (token) => backend.calendarLinkTokenCurrent(viewer, token));
    if (!open.current) return;
    if (!result.ok) {
      setProgress({ status: "failed", choice, message: result.message });
      return;
    }
    try {
      // iOS hands a webcal link to Calendar, which asks before it subscribes.
      await Linking.openURL(choice.link(result.token));
    } catch (error) {
      // The link holds the token, so only the failure itself is logged.
      logWarn("Calendar subscription link could not be opened", error, { route: "/subscribe-calendar" });
      if (!open.current) return;
      setProgress({ status: "idle" });
      Alert.alert("Couldn’t open your calendar", "Try again.");
      return;
    }
    if (!open.current) return;
    setProgress({ status: "idle" });
    router.back();
  }

  const row = (id: string) => ({
    testID: `subscribe-${id}`,
    selected: progress.status !== "idle" && progress.choice.id === id,
  });
  const eventChoice: Choice | null = eventId ? { id: "event", link: (token) => eventWebcal(API_URL, token, eventId) } : null;
  const allChoice: Choice = { id: "all", link: (token) => feedWebcal(API_URL, token) };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text variant="title">Subscribe</Text>
      <Text variant="body" color={colors.subtle}>
        A new link replaces your earlier one, and the earlier link stops working.
      </Text>
      {progress.status === "preparing" ? (
        <Text variant="body" color={colors.muted} accessibilityLiveRegion="polite">
          Preparing your link…
        </Text>
      ) : null}
      {progress.status === "failed" ? (
        <View style={styles.failed}>
          <Text variant="body" color={colors.danger} accessibilityRole="alert" selectable>
            {progress.message}
          </Text>
          <Button kind="secondary" label="Try again" onPress={() => void subscribe(progress.choice)} />
        </View>
      ) : null}
      {eventChoice ? (
        <RowGroup>
          <Row
            icon="calendar"
            label="This event"
            detail={eventTitle || null}
            {...row(eventChoice.id)}
            onPress={() => void subscribe(eventChoice)}
          />
        </RowGroup>
      ) : null}
      <RowGroup title="Your groups">
        {offersAllGroups(groups) ? (
          <Row
            icon="grid"
            label="All my groups"
            {...row(allChoice.id)}
            onPress={() => void subscribe(allChoice)}
          />
        ) : null}
        {groups.map((group) => (
          <Row
            key={group.groupId}
            label={group.name}
            leading={
              <View style={[styles.tile, { backgroundColor: group.color }]}>
                <Text variant="eyebrow" color={groupTextColor(group.color)} maxFontSizeMultiplier={1.2}>
                  {groupInitials(group.name)}
                </Text>
              </View>
            }
            {...row(group.groupId)}
            onPress={() =>
              void subscribe({ id: group.groupId, link: (token) => feedWebcal(API_URL, token, group.groupId) })
            }
          />
        ))}
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 0, backgroundColor: colors.paper },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  failed: { gap: space.md },
  tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
});
