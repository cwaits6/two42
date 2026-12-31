import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Passkey } from "@/auth/passkeys";
import { Failure } from "@/screens/messages/backup/Page";
import { backend } from "@/services";
import { within } from "@/shared/within";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { PASSKEY_COPY as COPY } from "./passkeyCopy";

/** Longer than this for the list counts as not being able to read it. */
const WAIT_MS = 5_000;

/** The passkeys to ask about, or null when it couldn't be told whether there are any. */
async function toDelete(): Promise<Passkey[] | null> {
  const [ready, state] = await Promise.all([
    within(WAIT_MS, backend.passkeys.ready(), null),
    within(WAIT_MS, backend.passkeys.state().catch(() => null), null),
  ]);
  if (ready?.on === false || state?.passkeys.length === 0) return [];
  return ready?.on && state ? state.passkeys : null;
}

/**
 * After a password change or reset: offers to delete the passkeys on the
 * account, since someone who got in could have added one. Runs `onDone` at once
 * when there are none or they are off, and says so when they can't be read.
 */
export function DeletePasskeysOffer({ onDone }: { onDone: () => void }) {
  const colors = useColors();
  const [passkeys, setPasskeys] = useState<Passkey[] | "unread" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const done = useRef(onDone);
  const asked = useRef(false);
  useEffect(() => {
    done.current = onDone;
    // A check that answers after a later password change replaced this offer must not close that one.
    return () => {
      done.current = () => {};
    };
  }, [onDone]);

  const check = useCallback(async () => {
    const found = await toDelete();
    if (found?.length === 0) done.current();
    else setPasskeys(found ?? "unread");
  }, []);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void check();
  }, [check]);

  if (!passkeys) return null;

  async function deleteAll(all: Passkey[]) {
    setBusy(true);
    setFailure(null);
    const gone = await backend.passkeys.delete(all.map((p) => p.id));
    setBusy(false);
    if (gone) done.current();
    else setFailure(COPY.notDeletedAll);
  }

  async function checkAgain() {
    setBusy(true);
    await check();
    setBusy(false);
  }

  if (passkeys === "unread") {
    return (
      <Card style={styles.card} testID="delete-passkeys-unread">
        <Text variant="heading" accessibilityRole="header">
          {COPY.unreadTitle}
        </Text>
        <Text variant="body" color={colors.subtle}>
          {COPY.unreadBody}
        </Text>
        <View style={styles.actions}>
          <Button label={COPY.tryAgain} busy={busy} onPress={() => void checkAgain()} testID="check-passkeys" />
          <Button kind="secondary" label={COPY.notNow} disabled={busy} onPress={onDone} testID="skip-passkeys" />
        </View>
      </Card>
    );
  }

  return (
    <Card style={styles.card} testID="delete-passkeys-offer">
      <Text variant="heading" accessibilityRole="header">
        {COPY.deleteAllTitle}
      </Text>
      <Text variant="body" color={colors.subtle}>
        {COPY.deleteAllBody}
      </Text>
      {passkeys.some((p) => p.opensBackup) ? <Text variant="bodyStrong">{COPY.opensBackup}</Text> : null}
      <Failure message={failure} />
      <View style={styles.actions}>
        <Button kind="danger" label={COPY.deleteAllConfirm} busy={busy} onPress={() => void deleteAll(passkeys)} testID="delete-passkeys" />
        <Button kind="secondary" label={COPY.keepAll} disabled={busy} onPress={onDone} testID="keep-passkeys" />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  actions: { gap: space.sm },
});
