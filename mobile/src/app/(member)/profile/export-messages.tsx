import { Redirect, Stack } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet } from "react-native";

import { MESSAGES_EXPORT_FILE } from "@/data/messages/export";
import type { Viewer } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { WhenUnlocked } from "@/screens/messages/lock/LockedMessages";
import { shareDataFile } from "@/screens/account/shareDataFile";
import { backend, session } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function ExportMessages() {
  const viewer = useViewer();
  if (viewer.role === "pending") return <Redirect href="/" />;
  return (
    <WhenUnlocked viewer={viewer} title="Export my messages">
      <ExportPage viewer={viewer} />
    </WhenUnlocked>
  );
}

function ExportPage({ viewer }: { viewer: Viewer }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef(false);

  async function exportMessages() {
    if (running.current) return;
    running.current = true;
    setFailure(null);
    setBusy(true);
    const startedAs = viewer.userId;
    try {
      const result = await backend.exportMessages(viewer).catch(() => null);
      const stillOwner = () => {
        const now = session.get();
        return now.status === "signedIn" && now.userId === startedAs;
      };
      // Someone who signed out meanwhile never has their messages offered to whoever holds the phone next.
      if (!stillOwner()) return;
      if (!result) setFailure(failureMessage("export your messages"));
      else if (!result.ok) setFailure(result.message);
      else if (!(await shareDataFile(result.json, MESSAGES_EXPORT_FILE, stillOwner))) setFailure(failureMessage("export your messages"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: "Export my messages" }} />
      <Screen>
        <Card style={styles.card}>
          <Text variant="heading">Export my messages</Text>
          <Text variant="body" color={colors.subtle}>
            Your phone opens your direct messages and chats and saves them to a file: who said what and when, edits,
            mentions and reactions. Deleted messages and photos aren’t included, and neither is anything this phone
            can’t open, such as messages sent before it joined a conversation.
          </Text>
          <Text variant="body" color={colors.subtle}>
            two42 can’t read your messages, so the file is made here and never sent to two42. It goes only where you
            share it.
          </Text>
          {failure ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert">
              {failure}
            </Text>
          ) : null}
          <AdaptiveRow style={styles.actions}>
            <Button
              label={busy ? "Exporting…" : "Export my messages"}
              busy={busy}
              testID="export-messages"
              onPress={() => void exportMessages()}
            />
          </AdaptiveRow>
        </Card>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  actions: { gap: space.sm, flexWrap: "wrap" },
});
