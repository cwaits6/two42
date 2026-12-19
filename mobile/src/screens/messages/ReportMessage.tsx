import { Stack } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { buildReport, earlierChoices, REPORT_EARLIER_MAX, REPORT_NOTE_MAX, reportable } from "@/data/messages/reportRequest";
import type { ChatMessage, OpenConversation } from "@/data/messages/types";
import { DELETED_MEMBER } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { colors, space } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";
import { Text } from "@/ui/Text";

import { messageLine } from "./MessageBubble";
import { personById } from "./people";

export const REPORT_SENT = "Report sent";
const REPORT_FAILED = "Couldn’t send the report. Check your connection and try again.";

export const photosLine = (count: number) => (count === 1 ? "1 photo" : `${count} photos`);

/** What the alert after sending says. */
export function sentMessage(photosNotSent: number): string {
  const sent = "Your church admins can read it now. The person who sent it isn’t told.";
  if (photosNotSent === 0) return sent;
  return `${sent} ${photosNotSent === 1 ? "1 photo" : `${photosNotSent} photos`} couldn’t be sent with it.`;
}

/**
 * Report message: says what goes to the church admins, lets the reporter
 * choose earlier messages to send with it and add a note, and sends once.
 */
export function ReportMessage({
  viewer,
  conversation,
  messageId,
  onClose,
}: {
  viewer: Viewer;
  conversation: OpenConversation;
  messageId: string;
  onClose: () => void;
}) {
  const view = useStore(conversation);
  const message = view.messages.find((m) => m.id === messageId) ?? null;
  // Fixed when the screen opens, so a message arriving meanwhile doesn't move the rows under a finger.
  const [offered] = useState(() => earlierChoices(view.messages, messageId));
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sending = useRef(false);

  const nameOf = (m: ChatMessage) => (m.mine ? "You" : (personById(view.people, m.senderId)?.name ?? DELETED_MEMBER));
  const canSend = !!message && reportable(message) && !busy;
  const full = chosen.length >= REPORT_EARLIER_MAX;
  const earlier = useMemo(() => offered.filter((m) => chosen.includes(m.id)), [offered, chosen]);

  function toggle(id: string) {
    setChosen((held) =>
      held.includes(id) ? held.filter((other) => other !== id) : held.length >= REPORT_EARLIER_MAX ? held : [...held, id],
    );
  }

  async function send() {
    // The header button stays live for a tap that lands before it shows as disabled.
    if (!message || !canSend || sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    const report = buildReport(message, earlier, note);
    const photos = message.photos.slice(0, report.photoCount).map((photo) => () => conversation.photo(photo.id));
    const result = await backend.reportMessage(viewer, report, photos).catch(() => ({ ok: false as const, message: REPORT_FAILED }));
    if (!result.ok) {
      sending.current = false;
      setBusy(false);
      setFailure(result.message);
      return;
    }
    // Shown before the screen closes: iOS drops an alert presented while its screen is going.
    Alert.alert(REPORT_SENT, sentMessage(result.photosNotSent), [{ text: "OK", onPress: onClose }], { cancelable: false });
  }

  return (
    <>
      {/* Closed mid-send, the report would still go, with nothing to say it did. */}
      <Stack.Screen options={{ title: "Report message", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={onClose}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!canSend} onPress={() => void send()}>
          Send
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {!message || !reportable(message) ? (
          <Empty message="This message can’t be reported. It may have been deleted." />
        ) : (
          <>
            <Text variant="callout" color={colors.muted}>
              Your church admins get a copy of this message, its photos, and any earlier messages you choose. They see only these copies,
              who sent each message and that you reported it, never the rest of the conversation.
              {view.kind === "chat" ? " If this is a group’s chat, that group’s leaders can see the report too." : ""}
            </Text>
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="report-failure">
                {failure}
              </Text>
            ) : null}
            <Card style={styles.card} testID="report-message">
              <Text variant="label" color={colors.subtle}>
                {nameOf(message)}
              </Text>
              <Text variant="body">{message.text.trim() || messageLine(message)}</Text>
              {message.photos.length > 0 ? (
                <View style={styles.photos}>
                  <Icon name="photo" size={16} tintColor={colors.subtle} />
                  <Text variant="callout" color={colors.subtle}>
                    {photosLine(message.photos.length)}
                  </Text>
                </View>
              ) : null}
            </Card>
            {offered.length > 0 ? (
              <RowGroup title="Earlier messages">
                {offered.map((m) => {
                  const selected = chosen.includes(m.id);
                  return (
                    <Row
                      key={m.id}
                      label={messageLine(m)}
                      detail={nameOf(m)}
                      trailing={
                        <Icon
                          name={selected ? "checkCircleFilled" : "circle"}
                          size={24}
                          tintColor={selected ? colors.clayText : colors.muted}
                        />
                      }
                      selected={selected}
                      disabled={busy || (full && !selected)}
                      onPress={() => toggle(m.id)}
                      testID={`report-earlier-${m.id}`}
                    />
                  );
                })}
              </RowGroup>
            ) : null}
            {offered.length > 0 ? (
              <Text variant="caption" color={colors.muted}>
                Choose up to {REPORT_EARLIER_MAX} to send with the report.
              </Text>
            ) : null}
            <Field
              label="Note (optional)"
              value={note}
              onChangeText={setNote}
              maxLength={REPORT_NOTE_MAX}
              editable={!busy}
              multiline
              hint="Anything your church admins should know."
              testID="report-note"
            />
            {/* The header button can be out of reach of a simulator flow, so the same action ends the form. */}
            <Row label="Send report" disabled={!canSend} onPress={() => void send()} testID="report-send" />
          </>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs },
  photos: { flexDirection: "row", alignItems: "center", gap: space.xs },
});
