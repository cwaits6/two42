import { Redirect, Stack } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { BackupFlow } from "@/screens/messages/backup/BackupFlow";
import { BACKUP_COPY as COPY } from "@/screens/messages/backup/copy";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** Settings › Messages backup: turn it on or off, and make a new key. */
export default function MessagesBackup() {
  const viewer = useViewer();
  const { state, reload } = useLoad(() => backend.backupOn(viewer), [viewer.userId], "/profile/messages-backup");
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (viewer.role === "pending") return <Redirect href="/" />;

  if (choosing) {
    return (
      <>
        <Stack.Screen options={{ title: COPY.settingsTitle }} />
        <BackupFlow
          viewer={viewer}
          prompt="offer"
          title={COPY.saveKeyTitle}
          onCancel={() => setChoosing(false)}
          onDone={() => {
            setChoosing(false);
            reload();
          }}
        />
      </>
    );
  }

  function turnOff() {
    Alert.alert(COPY.turnOff, COPY.turnOffConfirm, [
      { text: COPY.cancel, style: "cancel" },
      {
        text: COPY.turnOff,
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          setFailure(null);
          const result = await backend.turnOffBackup(viewer);
          setBusy(false);
          if (!result.ok) setFailure(result.message);
          else reload();
        },
      },
    ]);
  }

  const on = state.status === "ready" ? state.data : null;

  return (
    <>
      <Stack.Screen options={{ title: COPY.settingsTitle }} />
      <Screen>
        {state.status === "loading" ? <Loading label="Loading Messages backup" /> : null}
        {state.status === "failed" ? <Failed what="Messages backup" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && on === null ? (
          <Text variant="body" color={colors.subtle}>
            Messages isn’t available on this phone yet.
          </Text>
        ) : null}
        {on !== null ? (
          <Card style={styles.card} testID="messages-backup-settings">
            <Text variant="heading">{COPY.settingsTitle}</Text>
            <Text variant="bodyStrong" testID="messages-backup-status">
              {on ? COPY.backupOn : COPY.backupOff}
            </Text>
            <Text variant="body" color={colors.subtle}>
              {COPY.settingsHelp}
            </Text>
            {on ? (
              <Text variant="callout" color={colors.subtle}>
                {COPY.newKeyWarning}
              </Text>
            ) : null}
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert">
                {failure}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {on ? (
                <>
                  <Button kind="secondary" label={COPY.newKey} testID="messages-backup-new-key" onPress={() => setChoosing(true)} />
                  <Button kind="danger" label={COPY.turnOff} busy={busy} testID="messages-backup-off" onPress={turnOff} />
                </>
              ) : (
                <Button label={COPY.turnOn} testID="messages-backup-on" onPress={() => setChoosing(true)} />
              )}
            </View>
          </Card>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  // Stacked: the two labels don't fit side by side inside the card.
  actions: { marginTop: space.sm, gap: space.sm },
});
