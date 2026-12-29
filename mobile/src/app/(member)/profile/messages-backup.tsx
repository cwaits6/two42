import { Redirect, Stack } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { BackupFlow } from "@/screens/messages/backup/BackupFlow";
import { BACKUP_COPY as COPY } from "@/screens/messages/backup/copy";
import { KeyPage } from "@/screens/messages/backup/KeyPage";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** Settings › Messages backup: turn it on or off, see the key, and make a new one. */
export default function MessagesBackup() {
  const viewer = useViewer();
  const { state, reload } = useLoad(() => backend.backupStatus(viewer), [viewer.userId], "/profile/messages-backup");
  const [choosing, setChoosing] = useState<"offer" | "newKey" | { key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (viewer.role === "pending") return <Redirect href="/" />;

  const status = state.status === "ready" ? state.data : null;

  function finish() {
    setChoosing(null);
    reload();
  }

  if (choosing) {
    return (
      <>
        <Stack.Screen options={{ title: COPY.settingsTitle }} />
        {typeof choosing === "object" ? (
          <KeyPage messagesKey={choosing.key} onDone={finish} />
        ) : (
          <BackupFlow
            viewer={viewer}
            prompt={choosing}
            passkey={status?.passkey}
            onCancel={() => setChoosing(null)}
            onDone={finish}
          />
        )}
      </>
    );
  }

  async function getKey() {
    setBusy(true);
    setFailure(null);
    const held = await backend.backupKey(viewer);
    setBusy(false);
    if (held.ok) return setChoosing({ key: held.key });
    setFailure(held.why === "changed" ? COPY.keyChanged : COPY.noKeyHere);
    // Backup is off here now, and the page says so.
    if (held.why === "changed") reload();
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

  return (
    <>
      <Stack.Screen options={{ title: COPY.settingsTitle }} />
      <Screen>
        {state.status === "loading" ? <Loading label="Loading Messages backup" /> : null}
        {state.status === "failed" ? <Failed what="Messages backup" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && status === null ? (
          <Text variant="body" color={colors.subtle}>
            Messages isn’t available on this phone yet.
          </Text>
        ) : null}
        {status !== null ? (
          <Card style={styles.card} testID="messages-backup-settings">
            <Text variant="heading">{COPY.settingsTitle}</Text>
            <Text variant="bodyStrong" testID="messages-backup-status">
              {status.state === "on" ? COPY.onTitle : status.state === "waiting" ? COPY.waitingTitle : COPY.backupOff}
            </Text>
            <Text variant="body" color={colors.subtle}>
              {COPY.settingsHelp}
            </Text>
            {status.state === "waiting" ? (
              <Text variant="callout" color={colors.subtle}>
                {COPY.waitingBody}
              </Text>
            ) : null}
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert">
                {failure}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {status.state !== "off" ? (
                <>
                  <Button kind="secondary" label={COPY.getKey} disabled={busy} testID="messages-backup-get-key" onPress={getKey} />
                  <Button
                    kind="secondary"
                    label={COPY.newKey}
                    disabled={busy}
                    testID="messages-backup-new-key"
                    onPress={() => setChoosing("newKey")}
                  />
                  <Button kind="danger" label={COPY.turnOff} busy={busy} testID="messages-backup-off" onPress={turnOff} />
                </>
              ) : (
                <Button label={COPY.turnOn} testID="messages-backup-on" onPress={() => setChoosing("offer")} />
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
