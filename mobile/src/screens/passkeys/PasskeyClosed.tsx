import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Viewer } from "@/data/types";
import { BACKUP_COPY } from "@/screens/messages/backup/copy";
import { KeyPage } from "@/screens/messages/backup/KeyPage";
import { Failure, Page } from "@/screens/messages/backup/Page";
import { LOCK_COPY } from "@/screens/messages/lock/copy";
import { unlockForKey } from "@/screens/messages/lock/useMessagesLock";
import { backend } from "@/services";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";

import { CLOSED_COPY, PASSKEY_COPY } from "./passkeyCopy";

/** After adding a passkey that doesn't open the Messages backup on this phone: offers the key that does. */
export function PasskeyClosed({ viewer, onDone }: { viewer: Viewer; onDone: () => void }) {
  const [held, setHeld] = useState<{ key: string; stored: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function getKey() {
    setBusy(true);
    setFailure(null);
    if (!(await unlockForKey(viewer))) {
      setBusy(false);
      return setFailure(LOCK_COPY.locked);
    }
    const answer = await backend.backupKey(viewer);
    setBusy(false);
    if (answer.ok) setHeld(answer);
    else setFailure(answer.why === "changed" ? BACKUP_COPY.keyChanged : BACKUP_COPY.noKeyHere);
  }

  if (held) {
    // Never waited for: it can take as long as an upload, and if it fails Messages only offers the key again.
    const seen = () => void backend.keySeen(viewer, held.key).catch(() => undefined);
    return (
      <KeyPage
        messagesKey={held.key}
        notices={held.stored ? [] : [BACKUP_COPY.waitingBody]}
        onKept={seen}
        onDone={() => {
          seen();
          onDone();
        }}
      />
    );
  }
  return (
    <Page title={PASSKEY_COPY.added} body={CLOSED_COPY.body} testID="passkey-closed" focus>
      <Failure message={failure} />
      <View style={styles.actions}>
        <Button label={CLOSED_COPY.getKey} busy={busy} onPress={getKey} testID="passkey-get-key" />
        <Button kind="plain" label={PASSKEY_COPY.notNow} disabled={busy} onPress={onDone} testID="passkey-closed-not-now" />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({ actions: { gap: space.md } });
