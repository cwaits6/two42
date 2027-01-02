import { StyleSheet, View } from "react-native";

import type { Event } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { eventRootId } from "@/shared/coHosts";
import { forLine, RECEIVED_HEADING, receivedLine, SENT_HEADING, sentLine } from "@/shared/hostMessages";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

import { sentDate, useMessageSent } from "./messageSent";

/** "Sent messages" for a host, or "Messages from hosts" for someone they were sent to; nothing without any. */
export function HostMessages({ event, date, isHost }: { event: Event; date: string; isHost: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { timeZone } = useGroup().viewer;
  const { state, reload, refresh } = useLoad(
    () => backend.eventMessages(event.id, date, isHost),
    [event.id, date, isHost],
    "/g/[groupId]/calendar/[id]",
  );
  useMessageSent(eventRootId(event), sentDate(event, date), refresh);

  if (state.status === "failed") {
    return <Failed what={isHost ? "sent messages" : "messages from hosts"} reference={state.reference} onRetry={reload} />;
  }
  if (state.status === "loading" || state.data.rows.length === 0) return null;
  const now = new Date();
  const messages = state.data;
  const rows =
    messages.view === "sent"
      ? messages.rows.map((row) => ({ id: row.id, body: row.body, line: sentLine(row, timeZone, now), about: null }))
      : messages.rows.map((row) => ({
          id: row.id,
          body: row.body,
          line: receivedLine(row, timeZone, now),
          about: forLine(row.is_own, row.about_names),
        }));
  return (
    <Card testID="host-messages">
      <Text variant="heading">{messages.view === "sent" ? SENT_HEADING : RECEIVED_HEADING}</Text>
      {rows.map((row, index) => (
        <View key={row.id} style={[styles.row, index > 0 && styles.divided]}>
          <Text variant="callout" color={colors.muted}>
            {row.line}
          </Text>
          {row.about ? <Text variant="bodyStrong">{row.about}</Text> : null}
          <Text variant="body" selectable>
            {row.body}
          </Text>
        </View>
      ))}
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.xs },
    divided: { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  }),
);
