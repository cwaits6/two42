import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Passkey } from "@/auth/passkeys";
import { Failure } from "@/screens/messages/backup/Page";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { PASSKEY_COPY as COPY } from "./passkeyCopy";

/** Longer than this for the list, and the person goes on without being asked. */
const WAIT_MS = 5_000;

async function toDelete(): Promise<Passkey[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Passkey[]>((resolve) => {
    timer = setTimeout(() => resolve([]), WAIT_MS);
  });
  const read = Promise.all([backend.passkeys.ready(), backend.passkeys.state()]).then(
    ([{ on }, { passkeys }]) => (on ? passkeys : []),
    () => [],
  );
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * After a password change or reset: offers to delete the passkeys on the
 * account, since someone who got in could have added one. Runs `onDone` at once
 * when there are none, they are off or they can't be read.
 */
export function DeletePasskeysOffer({ onDone }: { onDone: () => void }) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const done = useRef(onDone);
  const asked = useRef(false);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void toDelete().then((found) => {
      if (found.length > 0) setPasskeys(found);
      else done.current();
    });
  }, []);

  if (!passkeys) return null;

  async function deleteAll(all: Passkey[]) {
    setBusy(true);
    setFailure(null);
    const gone = await backend.passkeys.delete(all.map((p) => p.id));
    setBusy(false);
    if (gone) done.current();
    else setFailure(COPY.notDeletedAll);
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
