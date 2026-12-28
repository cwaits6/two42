import { Redirect, Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { Viewer } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { BackupFlow } from "@/screens/messages/backup/BackupFlow";
import { BACKUP_COPY as COPY } from "@/screens/messages/backup/copy";
import { KeyPage } from "@/screens/messages/backup/KeyPage";
import { WhenUnlocked } from "@/screens/messages/lock/LockedMessages";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** Settings › Messages backup: turn it on or off, restore one this phone hasn't, see the key, and make a new one. */
export default function MessagesBackup() {
  const viewer = useViewer();
  if (viewer.role === "pending") return <Redirect href="/" />;
  return (
    <WhenUnlocked viewer={viewer} title={COPY.settingsTitle}>
      <BackupSettings viewer={viewer} />
    </WhenUnlocked>
  );
}

function BackupSettings({ viewer }: { viewer: Viewer }) {
  const { state, reload, reread } = useKeptLoad("backupStatus", () => backend.backupStatus(viewer), [viewer.userId], "/profile/messages-backup");
  const [choosing, setChoosing] = useState<"offer" | "newKey" | "restore" | "restoreKey" | { key: string; stored: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [leftOn, setLeftOn] = useState(false);
  const status = state.status === "ready" ? state.data : null;

  // A waiting backup is stored later by a retry, which nothing tells this page about.
  const waiting = status?.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reread, 5000);
    return () => clearInterval(timer);
  }, [waiting, reread]);

  const stored = status?.state === "off" ? status.stored : undefined;
  const restorable = stored === "unknown" ? undefined : stored;
  const note =
    status?.state === "waiting" ? COPY.waitingBody : stored === "unknown" ? COPY.storedUnknown : stored ? COPY.storedHere : null;

  function finish() {
    setChoosing(null);
    setLeftOn(false);
    reload();
  }

  // Never waited for: it can take as long as an upload, and if it fails Messages only offers the key again.
  const keySeen = (shown: string) => void backend.keySeen(viewer, shown).catch(() => undefined);

  if (choosing) {
    return (
      <>
        <Stack.Screen options={{ title: COPY.settingsTitle }} />
        {typeof choosing === "object" ? (
          <KeyPage
            messagesKey={choosing.key}
            notices={choosing.stored ? [] : [COPY.waitingBody]}
            onKept={() => keySeen(choosing.key)}
            onDone={() => {
              keySeen(choosing.key);
              finish();
            }}
          />
        ) : (
          <BackupFlow
            viewer={viewer}
            prompt={choosing}
            passkeys={status?.passkeys}
            // Read again: a new key that couldn't be made can have turned backup off here.
            onCancel={finish}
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
    if (held.ok) return setChoosing({ key: held.key, stored: held.stored });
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
          if (!result.ok) return setFailure(result.message);
          setLeftOn(result.another === true);
          reload();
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
              {status.state === "on" ? COPY.onTitle : status.state === "waiting" ? COPY.waitingTitle : status.stored ? COPY.backupOffHere : COPY.backupOff}
            </Text>
            <Text variant="body" color={colors.subtle}>
              {COPY.settingsHelp}
            </Text>
            {note ? (
              <Text variant="callout" color={colors.subtle} testID="messages-backup-note">
                {note}
              </Text>
            ) : null}
            {leftOn ? (
              <Text variant="callout" accessibilityRole="alert" testID="messages-backup-left-on">
                {COPY.turnedOffHere}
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
                <>
                  {restorable ? (
                    <Button
                      label={COPY.restoreMine}
                      testID="messages-backup-restore"
                      onPress={() => setChoosing(restorable === "passkey" ? "restore" : "restoreKey")}
                    />
                  ) : null}
                  <Button
                    kind={restorable ? "secondary" : "primary"}
                    label={COPY.turnOn}
                    testID="messages-backup-on"
                    onPress={() => setChoosing("offer")}
                  />
                </>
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
