import { useRouter } from "expo-router";
import { useId, useState } from "react";
import { Alert, Linking, Platform, Pressable, StyleSheet, View } from "react-native";

import type { Event, RsvpStatus } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { publishReply, queueReplySave, useReplyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import { getJoinState, hasMeeting, joinButtonLabel } from "@/shared/meetings";
import { replyKey, replyOpen } from "@/shared/replies";
import { useLoad } from "@/shared/useLoad";
import { formatEventDate, formatEventRange } from "@/shared/zone";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { addToCalendar } from "./addToCalendar";
import { useEventChanges } from "./calendar/eventChanges";
import { EventManage } from "./calendar/EventManage";
import { WhosComing } from "./calendar/WhosComing";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "yes", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "no", label: "Can’t go" },
];

const REPEATS: Record<string, string> = {
  daily: "Repeats daily",
  weekly: "Repeats weekly",
  monthly: "Repeats monthly",
  yearly: "Repeats yearly",
};

function directionsUrl(location: string): string {
  const query = encodeURIComponent(location);
  return Platform.OS === "ios" ? `https://maps.apple.com/?q=${query}` : `geo:0,0?q=${query}`;
}

/** One date of an event, read on its own so it works as a screen and as a pane beside the list. */
export function EventDetail({
  eventId,
  occurrence,
  onReplied,
  manage,
}: {
  eventId: string;
  occurrence: string | null;
  /** Where Edit event and Delete event go for someone who manages the calendar; none when left out. */
  manage?: "header" | "inline";
  /** Told of each saved reply, for a list beside this one that shows the same answer. */
  onReplied?: (event: Event, status: RsvpStatus | null) => void;
}) {
  const { viewer, group } = useGroup();
  const { state, reload, refresh, updateData } = useLoad(
    () => backend.event(viewer, group.groupId, eventId, occurrence),
    [group.groupId, eventId, occurrence],
    "/g/[groupId]/calendar/[id]",
  );
  const [saving, setSaving] = useState<RsvpStatus | null>(null);
  const self = useId();
  // A reply to this date saved somewhere else on the phone, such as Home's row, is read again here.
  useReplyChanges((change) => {
    if (change.from === self) return;
    // A first read still in flight may have started before the save, and which date it shows isn't known yet.
    if (state.status === "loading") return refresh();
    const shown = state.status === "ready" ? state.data : null;
    // Unavailable replies are read again too: the save shows the connection is back.
    if (!shown) return;
    const key = replyKey(shown.event, viewer.timeZone);
    // Even one that matches what is shown: a read still in flight may hold the answer before it.
    if (key.eventId === change.eventId && key.date === change.date) refresh();
  });
  // An add, edit or delete saved on this phone may have changed or removed this date.
  useEventChanges(() => refresh());
  const router = useRouter();

  if (state.status === "loading") return <Loading rows={2} label="Loading the event" />;
  if (state.status === "failed") return <Failed what="the event" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This event isn’t on the calendar any more." />;

  const detail = state.data;
  const { event } = detail;
  const replies = detail.replies === "unavailable" ? null : detail.replies;
  const zone = viewer.timeZone;
  const now = new Date();
  const joinState = getJoinState(now, event.start_time, event.end_time, event.meeting_lead_minutes);
  const canReply = !!replies && replyOpen(now, event.start_time, event.end_time);

  async function reply(status: RsvpStatus) {
    if (!replies) return;
    // Tapping the current answer again clears it, as on the web.
    const next = replies.mine === status ? null : status;
    setSaving(status);
    const key = replyKey(event, zone);
    const result = await queueReplySave(key, () => backend.setReply(viewer, event, next));
    setSaving(null);
    if (!result.ok) {
      Alert.alert("Not saved", result.message);
      return;
    }
    updateData((held) => {
      if (!held?.replies || held.replies === "unavailable") return held;
      const was = held.replies;
      // A refresh can land the saved answer first, so the held answer comes off even when it is the new one.
      const count = (s: RsvpStatus, n: number) => n + Number(next === s) - Number(was.mine === s);
      return { ...held, replies: { ...was, mine: next, going: count("yes", was.going), maybe: count("maybe", was.maybe) } };
    });
    publishReply({ eventId: key.eventId, date: key.date, status: next, from: self });
    onReplied?.(event, next);
  }

  // The date as read, which a save on this phone may have moved from the one asked for.
  const shownDate = occurrence ? event.start_time : null;
  return (
    <View style={styles.stack}>
      {manage === "header" ? <EventManage event={event} occurrence={shownDate} placement="header" /> : null}
      <View style={styles.head}>
        <View style={styles.eyebrowRow}>
          <Text variant="eyebrow" color={colors.marigoldText} style={styles.eyebrow}>
            {detail.groupName.toUpperCase()}
          </Text>
          {manage === "inline" ? <EventManage event={event} occurrence={shownDate} placement="inline" /> : null}
        </View>
        <Text variant="title">{event.title}</Text>
        <Text variant="body">{formatEventDate(event.start_time, zone)}</Text>
        <Text variant="body" color={colors.subtle}>
          {formatEventRange(event.start_time, event.end_time, zone)}
        </Text>
        {event.recurrence_frequency || event.series_id ? (
          <Text variant="callout" color={colors.muted}>
            {REPEATS[event.recurrence_frequency ?? "weekly"] ?? "Repeats"}
          </Text>
        ) : null}
      </View>

      {hasMeeting(event) && joinState !== "ended" ? (
        <Card>
          <Text variant="eyebrow" color={joinState === "live" ? colors.success : colors.marigoldText}>
            {joinState === "live" ? "LIVE NOW · ONLINE MEETING" : "ONLINE MEETING"}
          </Text>
          {event.meeting_url ? (
            <Button
              label={joinButtonLabel(event.meeting_url)}
              kind={joinState === "live" ? "primary" : "secondary"}
              onPress={() => Linking.openURL(event.meeting_url!)}
            />
          ) : null}
          {event.meeting_id ? <Text variant="callout" selectable>{`Meeting ID ${event.meeting_id}`}</Text> : null}
          {event.meeting_passcode ? <Text variant="callout" selectable>{`Passcode ${event.meeting_passcode}`}</Text> : null}
        </Card>
      ) : null}

      {replies ? (
        <Card>
          <Text variant="heading">Are you going?</Text>
          {canReply ? (
            <View style={styles.choices} accessibilityRole="radiogroup">
              {CHOICES.map((choice) => {
                const chosen = replies.mine === choice.status;
                return (
                  <Pressable
                    key={choice.status}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen, busy: saving === choice.status }}
                    disabled={!!saving}
                    onPress={() => reply(choice.status)}
                    style={({ pressed }) => [styles.choice, chosen && styles.chosen, pressed && { opacity: 0.7 }]}
                  >
                    <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText}>
                      {choice.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text variant="callout" color={colors.muted}>
              Replies are closed for this date.
            </Text>
          )}
          <WhosComing replies={replies} viewer={viewer} />
        </Card>
      ) : detail.replies === "unavailable" ? (
        <Card>
          <Text variant="heading">Are you going?</Text>
          <Text variant="callout" color={colors.muted}>
            Replies unavailable. Try again later.
          </Text>
        </Card>
      ) : null}

      {event.location ? (
        <Card>
          <Text variant="eyebrow" color={colors.marigoldText}>
            WHERE
          </Text>
          <Text variant="body" selectable>
            {event.location}
          </Text>
          <Button kind="secondary" label="Directions" onPress={() => Linking.openURL(directionsUrl(event.location!))} />
        </Card>
      ) : null}

      {event.description ? (
        <Card>
          <Text variant="eyebrow" color={colors.marigoldText}>
            ABOUT THIS EVENT
          </Text>
          <Text variant="body" selectable>
            {event.description}
          </Text>
        </Card>
      ) : null}

      <Button kind="secondary" label="Add to calendar" onPress={() => addToCalendar(event)} />
      <Button
        kind="secondary"
        label="Subscribe"
        testID="event-subscribe"
        // Subscribed to by the id its screen was opened with, as on the web: every date of a repeating event, the one date of an edited one.
        onPress={() => router.push({ pathname: "/subscribe-calendar", params: { eventId, eventTitle: event.title } })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { gap: space.xs },
  eyebrowRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  eyebrow: { flex: 1 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: MIN_TARGET,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.field,
    justifyContent: "center",
    flexGrow: 1,
    alignItems: "center",
  },
  chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
});
