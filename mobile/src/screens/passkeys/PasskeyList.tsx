import { Redirect, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Passkey } from "@/auth/passkeys";
import { ReadError } from "@/data/backend";
import type { Viewer } from "@/data/types";
import { logError } from "@/log";
import { askToRemove } from "@/screens/askToRemove";
import { showDialog } from "@/screens/churchAdmin/dialog";
import { Failure } from "@/screens/messages/backup/Page";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { formatInZone } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { alertWords } from "@/ui/alertWords";
import { Text } from "@/ui/Text";

import { PASSKEY_COPY as COPY } from "./passkeyCopy";
import { PasskeyClosed } from "./PasskeyClosed";
import { refusal } from "./refusal";

const ROUTE = "/profile/passkeys";

/** The person's passkeys, to add to and delete from. A phone that can't use one still lists and deletes them. */
export function PasskeyList({ viewer }: { viewer: Viewer }) {
  const colors = useColors();
  // Read together: a backup that is on here needs no warning.
  const account = async () => {
    const [found, backupHere] = await Promise.all([backend.passkeys.state(), backend.backupOnHere(viewer)]);
    return { ...found, backupHere: backupHere === true };
  };
  const { state, reload, refresh, refreshing, updateData } = useLoad(
    async () => {
      const ready = await backend.passkeys.ready();
      // No answer isn't "off": a dropped connection must not send the person away from what is on screen.
      if (ready.on === null) throw new ReadError(logError("Passkeys could not be checked", { code: "no_answer" }, { route: ROUTE }));
      if (!ready.on) return null;
      return { ...(await account()), can: ready.can };
    },
    [viewer.userId],
    ROUTE,
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const day = (at: string) => formatInZone(at, viewer.timeZone, { month: "long", day: "numeric", year: "numeric" });

  function starting() {
    setBusy(true);
    setDone(null);
    setFailure(null);
  }

  async function add() {
    starting();
    const added = await backend.passkeys.add(viewer);
    setBusy(false);
    if (!added.ok) {
      setFailure(refusal(added.why));
      // The list may have changed elsewhere, or the new one may be on it after all.
      if (added.why !== "cancelled") refresh();
      return;
    }
    setDone(COPY.added);
    setClosed(added.opensBackup === false);
    refresh();
  }

  async function remove(passkey: Passkey) {
    starting();
    const gone = await backend.passkeys.delete([passkey.id]);
    setBusy(false);
    if (!gone) return setFailure(COPY.notDeleted);
    setDone(COPY.deletedDone);
    updateData((shown) => shown && { ...shown, passkeys: shown.passkeys.filter((p) => p.id !== passkey.id) });
    refresh();
  }

  /** Asks the server again first: the passkey may have started opening the backup since the list was read. */
  async function askToDelete(listed: Passkey) {
    starting();
    const now = await backend.passkeys.state().catch(() => null);
    setBusy(false);
    if (!now) return setFailure(COPY.notDeleted);
    const passkey = now.passkeys.find((one) => one.id === listed.id);
    if (!passkey) return refresh();
    askToRemove(
      COPY.deleteTitle,
      passkey.opensBackup ? `${COPY.deleteBody}\n\n${COPY.opensBackup}` : COPY.deleteBody,
      COPY.deleteConfirm,
      () => void remove(passkey),
    );
  }

  /** Asks the server again first: what is on screen may be older than the last delete. */
  async function askToAdd() {
    starting();
    const now = await account().catch(() => null);
    if (now && !(now.deletedOpensBackup && !now.backupHere)) return add();
    setBusy(false);
    if (!now) return setFailure(COPY.notAdded);
    showDialog(...alertWords(COPY.warnTitle, COPY.warnBody, "two42"), [
      { text: COPY.cancel, style: "cancel" },
      { text: COPY.add, onPress: () => void add() },
    ]);
  }

  if (closed) return <PasskeyClosed viewer={viewer} onDone={() => setClosed(false)} />;
  if (state.status === "ready" && !state.data) return <Redirect href={"/profile/settings" as Href} />;

  const shown = state.status === "ready" ? state.data : null;
  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      {state.status === "loading" ? <Loading rows={1} label="Loading your passkeys" /> : null}
      {state.status === "failed" ? <Failed what="your passkeys" reference={state.reference} onRetry={reload} /> : null}
      {shown ? (
        <>
          {done ? (
            <Text variant="bodyStrong" accessibilityRole="alert" testID="passkeys-notice">
              {done}
            </Text>
          ) : null}
          <Text variant="body" color={colors.subtle}>
            {COPY.about}
          </Text>
          {shown.passkeys.length === 0 ? (
            <Text variant="body" testID="passkeys-empty">
              {COPY.empty}
            </Text>
          ) : null}
          {shown.passkeys.map((passkey, index) => (
            <Card key={passkey.id} style={styles.card} testID={`passkey-${index}`}>
              <View>
                <Text variant="heading">{passkey.name ?? COPY.unnamed}</Text>
                <Text variant="body" color={colors.subtle}>{`Added ${day(passkey.createdAt)}`}</Text>
                {passkey.lastUsedAt ? <Text variant="body" color={colors.subtle}>{`Last used ${day(passkey.lastUsedAt)}`}</Text> : null}
              </View>
              <Button
                kind="secondary"
                label={COPY.delete}
                accessibilityLabel={`Delete ${passkey.name ?? COPY.unnamed}, added ${day(passkey.createdAt)}`}
                disabled={busy}
                onPress={() => void askToDelete(passkey)}
                testID={`passkey-delete-${index}`}
              />
            </Card>
          ))}
          <Failure message={failure} />
          {shown.can ? (
            <Button
              label={COPY.add}
              busy={busy}
              onPress={() => void askToAdd()}
              testID="passkey-add"
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ card: { gap: space.md } });
