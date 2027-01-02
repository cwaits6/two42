import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, Platform, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";

import { API_URL } from "@/config";
import { offersAllGroups } from "@/groups/activeGroup";
import { logWarn } from "@/log";
import { useMember, useViewer } from "@/member/MemberContext";
import { NO_CALENDAR_APP, NoCalendarApp } from "@/screens/calendar/NoCalendarApp";
import { createLinkTokens, eventUrl, feedUrl } from "@/screens/calendar/subscribeLinks";
import { webcalUrl } from "@/screens/supperClub/calendarLink";
import { backend } from "@/services";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { showDialog } from "@/ui/dialog";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { useSheetEnd } from "@/ui/sheetEnd";
import { Text } from "@/ui/Text";

const tokens = createLinkTokens(() => backend.calendarLinkToken());

const SOURCE = { route: "/subscribe-calendar", name: "Calendar subscription link" };

/** `link` gives the web address, which other calendar apps take too. */
type Choice = { id: string; link: (token: string) => string };
type Progress =
  | { status: "idle" }
  | { status: "preparing"; choice: Choice }
  | { status: "failed"; choice: Choice; message: string }
  | { status: "no-app"; choice: Choice; link: string };

/** Subscribe from the phone's Calendar app: every group, one group, or the event the sheet was opened from. */
export default function SubscribeCalendar() {
  const colors = useColors();
  const styles = useStyles();
  const { eventId, eventTitle } = useLocalSearchParams<{ eventId?: string; eventTitle?: string }>();
  const { groups } = useMember();
  const viewer = useViewer();
  const router = useRouter();
  const [progress, setProgress] = useState<Progress>({ status: "idle" });
  const busy = progress.status === "preparing";
  const noApp = progress.status === "no-app";
  useReadOutOnAndroid(progress.status === "failed" ? progress.message : noApp ? NO_CALENDAR_APP : null);
  const page = useRef<ScrollViewInstance>(null);
  // The message shows above the groups, which a member of many may have scrolled past.
  useEffect(() => {
    if (noApp) page.current?.scrollTo({ y: 0, animated: false });
  }, [noApp]);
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
    const link = choice.link(result.token);
    try {
      // iOS hands a webcal link to Calendar, which asks before it subscribes.
      await Linking.openURL(webcalUrl(link));
    } catch (error) {
      // The link holds the token, so only the failure itself is logged.
      logWarn(`${SOURCE.name} could not be opened`, error, { route: SOURCE.route });
      if (!open.current) return;
      // Android has no standard app for these links.
      if (Platform.OS === "android") {
        setProgress({ status: "no-app", choice, link });
        return;
      }
      setProgress({ status: "idle" });
      showDialog("Couldn’t open your calendar", "Try again.");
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
  const eventChoice: Choice | null = eventId ? { id: "event", link: (token) => eventUrl(API_URL, token, eventId) } : null;
  const allChoice: Choice = { id: "all", link: (token) => feedUrl(API_URL, token) };

  return (
    <ScrollView ref={page} style={styles.page} contentContainerStyle={[styles.content, useSheetEnd()]}>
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
      {progress.status === "no-app" ? <NoCalendarApp link={progress.link} source={SOURCE} show={showDialog} /> : null}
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
              void subscribe({ id: group.groupId, link: (token) => feedUrl(API_URL, token, group.groupId) })
            }
          />
        ))}
      </RowGroup>
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
    failed: { gap: space.md },
    tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  }),
);
