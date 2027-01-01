import { Stack, usePreventRemove } from "expo-router";
import { useRef, useState } from "react";
import { Platform, StyleSheet } from "react-native";

import { REPORT_NOTE_MAX } from "@/data/messages/reportRequest";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { Row } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";
import { alertWords } from "@/ui/alertWords";
import { Text } from "@/ui/Text";

import { showDialog } from "./churchAdmin/dialog";
import { REPORT_TITLES, type ReportTarget } from "./reportTarget";

export const REPORT_THANKS = "Thanks. A church admin will look at this.";
const REPORT_FAILED = "Couldn’t send the report. Check your connection and try again.";

/** Report a prayer request, a comment or a profile: shows what goes to the church admins, takes a note, and sends once. */
export function ReportContent({ viewer, target, onClose }: { viewer: Viewer; target: ReportTarget | null; onClose: () => void }) {
  const colors = useColors();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const sending = useRef(false);
  const title = target ? REPORT_TITLES[target.kind] : "Report";
  const canSend = !!target && !busy;
  const sendLabel = busy && !sent ? "Sending…" : "Send report";
  // Android's Back would leave mid-send; released once sent so the acknowledgement can close the screen.
  usePreventRemove(busy && !sent, () => {});

  async function send() {
    // The header button stays live for a tap that lands before it shows as disabled.
    if (!target || !canSend || sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    const result = await backend
      .reportContent(viewer, { kind: target.kind, id: target.id, note })
      .catch(() => ({ ok: false as const, message: REPORT_FAILED }));
    if (!result.ok) {
      sending.current = false;
      setBusy(false);
      setFailure(result.message);
      return;
    }
    setSent(true);
    // Shown before the screen closes: iOS drops an alert presented while its screen is going.
    // Android's Back closes the message, and the finished form goes with it.
    const closing = Platform.OS === "android" ? { onDismiss: onClose } : { cancelable: false };
    showDialog(...alertWords(REPORT_THANKS, undefined, "two42"), [{ text: "OK", onPress: onClose }], closing);
  }

  return (
    <>
      {/* Closed mid-send, the report would still go, with nothing to say it did. */}
      <Stack.Screen options={{ title, gestureEnabled: !busy, headerBackVisible: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={onClose}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!canSend} onPress={() => void send()}>
          {sendLabel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {!target ? (
          <Empty message="There’s nothing to report here. Go back and choose Report again." />
        ) : (
          <>
            <Text variant="callout" color={colors.muted}>
              {target.kind === "profile"
                ? "Your church admins get a copy of this person’s name and photo as they are now, and that you reported them. They aren’t told who reported them."
                : "Your church admins get a copy of this as it is now, who wrote it and that you reported it. The person who wrote it isn’t told who reported it."}
            </Text>
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="report-failure">
                {failure}
              </Text>
            ) : null}
            <Card style={styles.card} testID="report-content">
              <Text variant="label" color={colors.subtle}>
                {target.writer}
              </Text>
              {target.text.trim() ? <Text variant="body">{target.text.trim()}</Text> : null}
              <Text variant="callout" color={colors.muted}>
                {target.where}
              </Text>
            </Card>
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
            <Row label={sendLabel} disabled={!canSend} onPress={() => void send()} testID="report-send" />
          </>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs },
});
