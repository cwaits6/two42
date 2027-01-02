import { Linking, Pressable, StyleSheet, View } from "react-native";

import { getJoinState, joinButtonLabel } from "@/shared/meetings";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { showDialog } from "@/ui/dialog";
import { Text } from "@/ui/Text";

import type { HomeOpen, StartingNowEvent } from "./groupHome";

/** Home's one big panel: Clay, from the join window opening until the ended grace period runs out. */
export function StartingNow({ event, now, onOpen }: { event: StartingNowEvent; now: Date; onOpen: (open: HomeOpen) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const { meetingUrl, meetingId, passcode, recordings } = event;
  const ended = getJoinState(now, event.startTime, event.endTime, event.leadMinutes) === "ended";
  // An event can end while Home is open; with no recording to offer, the panel goes with it.
  if (ended && !recordings) return null;
  const details = [meetingId && `Meeting ID ${meetingId}`, passcode && `Passcode ${passcode}`].filter(Boolean).join(" · ");
  const whatToEnter = passcode ? "the meeting ID and passcode" : "the meeting ID";

  function join(url: string) {
    Linking.openURL(url).catch(() =>
      showDialog(
        "Couldn’t open the meeting",
        meetingId ? `Open your meeting app and enter ${whatToEnter}.` : "Check that your meeting app is installed, then try again.",
      ),
    );
  }

  return (
    <View style={styles.panel} testID="home-starting-now">
      <AdaptiveRow style={styles.status}>
        <View style={styles.dot} />
        <Text variant="bodyStrong" color={colors.white} style={styles.statusText}>
          {ended ? "This event has ended" : "Starting now"}
        </Text>
      </AdaptiveRow>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={event.title}
        accessibilityHint="Opens the event"
        onPress={() => onOpen(event.open)}
        style={({ pressed }) => [styles.title, pressed && styles.pressed]}
      >
        <Text variant="title" color={colors.white}>
          {event.title}
        </Text>
      </Pressable>
      {ended && recordings ? (
        <>
          <Text variant="callout" color={colors.white}>
            Missed it? The recording is posted to Lessons.
          </Text>
          <Button
            kind="secondary"
            label="Watch the recording"
            accessibilityHint="Opens Lessons"
            onPress={() => onOpen(recordings)}
          />
        </>
      ) : (
        <>
          {meetingUrl ? (
            <Button kind="secondary" label={joinButtonLabel(meetingUrl)} onPress={() => join(meetingUrl)} />
          ) : (
            <Text variant="callout" color={colors.white}>{`Open your meeting app and enter ${whatToEnter}.`}</Text>
          )}
          {details ? (
            <Text variant="callout" color={colors.white} selectable>
              {details}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    panel: { backgroundColor: colors.clay, borderRadius: radius.lg, padding: space.xl, gap: space.sm },
    status: { gap: space.sm },
    statusText: adaptiveText,
    dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.marigold },
    title: { minHeight: MIN_TARGET, justifyContent: "center" },
    pressed: { opacity: 0.7 },
  }),
);
