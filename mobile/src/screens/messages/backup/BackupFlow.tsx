import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Restored } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { formatEventTime } from "@/shared/zone";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

import { BACKUP_COPY as COPY, waitMessage } from "./copy";
import { KeyPage } from "./KeyPage";
import { Failure, Page } from "./Page";

type Step =
  | { at: "offer" | "newKey" | "on" | "waiting" | "restore" | "startFresh" }
  /** `alone`: opened by itself, since a passkey couldn't do it. */
  | { at: "key"; key: string; stored: boolean; alone: boolean }
  | { at: "restoreKey"; alone: boolean };

/**
 * Turning on backup, restoring one, and making a new key. Messages shows it before the list on a
 * new phone, the first time, and for its one reminder; Settings shows it on a tap. `onDone` leaves.
 */
export function BackupFlow({
  viewer,
  prompt,
  passkey = false,
  onDone,
  onCancel,
}: {
  viewer: Viewer;
  prompt: "restore" | "restoreKey" | "offer" | "remind" | "newKey";
  /** For a new key: whether a passkey opens the backup it replaces. */
  passkey?: boolean;
  onDone: () => void;
  /** From Settings: Cancel in place of Not now, which leaves everything as it was. */
  onCancel?: () => void;
}) {
  // `moved` once a step has changed: the first page's focus is the screen's own.
  const [{ step, moved }, setPage] = useState<{ step: Step; moved: boolean }>({
    step: prompt === "restoreKey" ? { at: prompt, alone: false } : { at: prompt === "remind" ? "offer" : prompt },
    moved: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Set before the first await, so a second tap can't start while the first is still running.
  const running = useRef(false);

  function setStep(next: Step) {
    setFailure(null);
    setPage({ step: next, moved: true });
  }

  /** Runs one choice at a time. */
  async function once(what: string, choice: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(what);
    setFailure(null);
    try {
      await choice();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  async function withKey(alone: boolean) {
    const made = await backend.turnOnBackup(viewer, "key");
    if (made.ok) setStep({ at: "key", key: made.key, stored: made.stored, alone });
    else setFailure(made.why === "failed" ? made.message : COPY.stillOff);
  }

  const turnOn = () =>
    once("passkey", async () => {
      const made = await backend.turnOnBackup(viewer, "passkey");
      if (made.ok) setStep({ at: made.stored ? "on" : "waiting" });
      else if (made.why === "needs_key") await withKey(true);
      else setFailure(made.why === "failed" ? made.message : COPY.stillOff);
    });

  const newKey = () =>
    once("new", async () => {
      const made = await backend.makeNewKey(viewer);
      if (made.ok) setStep({ at: "key", key: made.key, stored: made.stored, alone: false });
      else if (made.why === "needs_key") setFailure(COPY.newKeyNeedsPasskey);
      else setFailure(made.why === "failed" ? made.message : COPY.newKeyDeclined);
    });

  /** What a try that restored nothing says; a passkey that can't do it opens the key entry instead. */
  function notRestored(result: Exclude<Restored, { ok: true }>) {
    if (result.why === "needs_key") setStep({ at: "restoreKey", alone: true });
    else if (result.why === "declined") setFailure(COPY.notRestored);
    else if (result.why === "wrong_key") setFailure(COPY.wrongKey);
    else if (result.why === "wait") setFailure(waitMessage(formatEventTime(result.until, viewer.timeZone)));
    else setFailure(result.message);
  }

  const restore = (how: "passkey" | "key", run: () => Promise<Restored>) =>
    once(how, async () => {
      const result = await run();
      if (result.ok) onDone();
      else notRestored(result);
    });

  const startFresh = (
    <Button
      kind="plain"
      label={COPY.startFresh}
      disabled={busy !== null}
      onPress={() => setStep({ at: "startFresh" })}
      testID="backup-start-fresh-open"
    />
  );

  switch (step.at) {
    case "key":
      return (
        <KeyPage
          messagesKey={step.key}
          notices={[...(step.alone ? [COPY.keyNotice] : []), ...(step.stored ? [] : [COPY.waitingBody])]}
          onDone={onDone}
        />
      );

    case "on":
      return (
        <Page key="on" testID="backup-on" title={COPY.onTitle} body={COPY.onBody} focus={moved}>
          <Button label={COPY.done} onPress={onDone} testID="backup-done" />
        </Page>
      );

    case "waiting":
      return (
        <Page key="waiting" testID="backup-waiting" title={COPY.waitingTitle} body={COPY.waitingBody} focus={moved}>
          <Button label={COPY.done} onPress={onDone} testID="backup-done" />
        </Page>
      );

    case "restore":
      return (
        <Page key="restore" testID="backup-restore" title={COPY.restoreTitle} body={COPY.restoreBody} focus={moved}>
          <Failure message={failure} />
          <Restoring shown={busy !== null} />
          <View style={styles.actions}>
            <Button
              label={COPY.restoreMine}
              busy={busy === "passkey"}
              disabled={busy !== null}
              onPress={() => restore("passkey", () => backend.restoreWithPasskey(viewer))}
              testID="backup-restore-passkey"
            />
            <Button
              kind="secondary"
              label={COPY.useKey}
              disabled={busy !== null}
              onPress={() => setStep({ at: "restoreKey", alone: false })}
              testID="backup-use-key"
            />
            {startFresh}
          </View>
        </Page>
      );

    case "restoreKey":
      return (
        <Page
          key="restoreKey"
          testID="backup-restore-key"
          title={COPY.restoreTitle}
          body={step.alone ? COPY.restoreKeyNotice : COPY.restoreKeyBody}
          focus={moved}
        >
          <KeyEntry
            busy={busy === "key"}
            error={failure}
            onChange={() => setFailure(null)}
            onRestore={(typed) => restore("key", () => backend.restoreBackup(viewer, typed))}
          />
          <View style={styles.actions}>
            {prompt === "restore" ? (
              <Button kind="plain" label={COPY.back} disabled={busy !== null} onPress={() => setStep({ at: "restore" })} testID="backup-back" />
            ) : null}
            {startFresh}
          </View>
        </Page>
      );

    case "startFresh":
      return (
        <Page key="startFresh" testID="backup-start-fresh" title={COPY.startFresh} body={COPY.startFreshBody} focus={moved}>
          <Failure message={failure} />
          <View style={styles.actions}>
            <Button
              label={COPY.startFresh}
              testID="backup-start-fresh-confirm"
              busy={busy === "fresh"}
              onPress={() =>
                once("fresh", async () => {
                  try {
                    await backend.startFresh(viewer);
                    setStep({ at: "offer" });
                  } catch {
                    setFailure(COPY.notStartedFresh);
                  }
                })
              }
            />
            <Button
              kind="plain"
              label={COPY.back}
              disabled={busy !== null}
              onPress={() => setStep(prompt === "restore" ? { at: "restore" } : { at: "restoreKey", alone: false })}
              testID="backup-back"
            />
          </View>
        </Page>
      );

    case "newKey":
      return (
        <Page
          key="newKey"
          testID="backup-new-key"
          title={COPY.newKey}
          body={passkey ? COPY.newKeyPasskeyBody : COPY.newKeyBody}
          focus={moved}
        >
          <Failure message={failure} />
          <View style={styles.actions}>
            <Button label={COPY.newKey} busy={busy === "new"} onPress={newKey} testID="backup-new-key-confirm" />
            <Button kind="plain" label={COPY.cancel} disabled={busy !== null} onPress={onCancel} testID="backup-cancel" />
          </View>
        </Page>
      );

    case "offer":
      return (
        <Page key="offer" testID="backup-offer" title={COPY.offerTitle} body={COPY.offerBody} focus={moved}>
          <Failure message={failure} />
          <View style={styles.actions}>
            <Button label={COPY.turnOn} busy={busy === "passkey"} disabled={busy !== null} onPress={turnOn} testID="backup-turn-on" />
            <Button
              kind="secondary"
              label={COPY.useKey}
              busy={busy === "key"}
              disabled={busy !== null}
              onPress={() => once("key", () => withKey(false))}
              testID="backup-use-key"
            />
            {onCancel ? (
              <Button kind="plain" label={COPY.cancel} disabled={busy !== null} testID="backup-cancel" onPress={onCancel} />
            ) : (
              <Button
                kind="plain"
                label={COPY.notNow}
                disabled={busy !== null}
                testID="backup-not-now"
                onPress={() =>
                  once("dismiss", async () => {
                    // Messages opens even when the choice couldn't be kept: the offer only comes again.
                    await backend.dismissBackupOffer(viewer).catch(() => undefined);
                    onDone();
                  })
                }
              />
            )}
          </View>
        </Page>
      );
  }
}

function Restoring({ shown }: { shown: boolean }) {
  return shown ? (
    <Text variant="callout" color={colors.subtle} accessibilityLiveRegion="polite">
      {COPY.restoring}
    </Text>
  ) : null;
}

function KeyEntry({
  busy,
  error,
  onChange,
  onRestore,
}: {
  busy: boolean;
  error: string | null;
  onChange: () => void;
  onRestore: (typed: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState(false);
  return (
    <>
      <Field
        label={COPY.keyLabel}
        value={typed}
        onChangeText={(text) => {
          setTyped(text);
          onChange();
        }}
        // A password field for the web app's host, so the password app offers a key saved by an earlier version above the keyboard.
        textContentType="password"
        autoComplete="current-password"
        secureTextEntry={!shown}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={() => onRestore(typed)}
        error={error}
        testID="backup-key-field"
      />
      <Button kind="plain" label={shown ? COPY.hideKey : COPY.showKey} onPress={() => setShown((s) => !s)} testID="backup-show-key" />
      <Restoring shown={busy} />
      <Button
        label={COPY.restore}
        busy={busy}
        disabled={typed.trim() === ""}
        onPress={() => onRestore(typed)}
        testID="backup-restore-button"
      />
    </>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.md },
});
