import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Viewer } from "@/data/types";
import { formatEventTime } from "@/shared/zone";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { BACKUP_COPY as COPY, waitMessage } from "./copy";
import { copyKey, saveToPasswordApp, shareKey } from "./keepKey";
import { KeyGroups } from "./KeyGroups";

type Step = "offer" | "writeDown" | "notSaved" | "saved" | "restore" | "startFresh";

/**
 * What Messages shows before the list: restoring on a new phone, the offer to
 * back up the first time, or its one reminder. `onDone` shows the list.
 */
export function BackupFlow({
  viewer,
  prompt,
  onDone,
  onCancel,
  title = COPY.offerTitle,
}: {
  viewer: Viewer;
  prompt: "restore" | "offer" | "remind";
  onDone: () => void;
  /** From Settings: Cancel in place of Not now, which leaves everything as it was. */
  onCancel?: () => void;
  title?: string;
}) {
  const [step, setStep] = useState<Step>(prompt === "restore" ? "restore" : "offer");
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Set before the first await, so a second tap can't start while the first is still running.
  const running = useRef(false);

  /** Runs one choice at a time: Not now, Start fresh, or a way to keep the key. */
  async function once(what: string, step: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(what);
    setFailure(null);
    try {
      await step();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  /** The key is made and the first backup stored on the first choice; every later choice keeps the same key. */
  function withKey(what: string, then: (made: string) => Promise<void>) {
    return once(what, async () => {
      let made = key;
      if (!made) {
        const result = await backend.turnOnBackup(viewer);
        if (!result.ok) {
          setFailure(result.message);
          return;
        }
        made = result.key;
        setKey(made);
      }
      await then(made);
    });
  }

  const toPasswordApp = () => withKey("password", async (made) => setStep((await saveToPasswordApp(viewer, made)) ? "saved" : "notSaved"));
  const somewhereElse = () =>
    withKey("share", async (made) => {
      if (await shareKey(made)) onDone();
      else setStep("notSaved");
    });

  if (step === "restore") {
    return <Restore viewer={viewer} onRestored={onDone} onStartFresh={() => setStep("startFresh")} />;
  }

  if (step === "startFresh") {
    return (
      <Screen>
        <View style={styles.block} testID="backup-start-fresh">
          <Text variant="title" accessibilityRole="header">
            {COPY.startFreshTitle}
          </Text>
          <Text variant="body" color={colors.subtle}>
            {COPY.startFreshBody}
          </Text>
        </View>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert">
            {failure}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <Button
            label={COPY.startFresh}
            testID="backup-start-fresh-confirm"
            busy={busy === "fresh"}
            onPress={() =>
              once("fresh", async () => {
                try {
                  await backend.startFresh(viewer);
                  setStep("offer");
                } catch {
                  setFailure(COPY.notStartedFresh);
                }
              })
            }
          />
          <Button kind="plain" label={COPY.back} onPress={() => setStep("restore")} />
        </View>
      </Screen>
    );
  }

  if (step === "writeDown" && key) {
    return (
      <Screen>
        <View style={styles.block} testID="backup-write-down">
          <Text variant="title" accessibilityRole="header">
            {COPY.writeDownTitle}
          </Text>
          <Text variant="body" color={colors.subtle}>
            {COPY.writeDownBody}
          </Text>
        </View>
        <KeyGroups messagesKey={key} />
        <CopyAndDone messagesKey={key} onDone={onDone} />
      </Screen>
    );
  }

  if (step === "saved") {
    return (
      <Screen>
        <View style={styles.block} testID="backup-saved">
          <Text variant="title" accessibilityRole="header">
            {COPY.savedTitle}
          </Text>
          <Text variant="body" color={colors.subtle}>
            {COPY.savedBody}
          </Text>
        </View>
        <Button label={COPY.done} onPress={onDone} testID="backup-done" />
      </Screen>
    );
  }

  if (step === "notSaved" && key) {
    return (
      <Screen>
        <View style={styles.block} testID="backup-not-saved">
          <Text variant="title" accessibilityRole="header">
            {COPY.notSavedTitle}
          </Text>
          <Text variant="body" color={colors.subtle}>
            {COPY.notSavedBody}
          </Text>
        </View>
        <KeyGroups messagesKey={key} />
        <View style={styles.actions}>
          <Button label={COPY.saveToPasswordApp} busy={busy === "password"} onPress={toPasswordApp} testID="backup-password-app" />
          <SomewhereElse busy={busy === "share"} onPress={somewhereElse} />
        </View>
        <CopyAndDone messagesKey={key} onDone={onDone} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.block} testID="backup-offer">
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="body" color={colors.subtle}>
          {onCancel ? COPY.newKeyBody : COPY.offerBody}
        </Text>
      </View>
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button label={COPY.saveToPasswordApp} busy={busy === "password"} onPress={toPasswordApp} testID="backup-password-app" />
        <SomewhereElse busy={busy === "share"} onPress={somewhereElse} />
        <Button
          kind="secondary"
          label={COPY.writeItDown}
          busy={busy === "write"}
          testID="backup-write-it-down"
          onPress={() => withKey("write", async () => setStep("writeDown"))}
        />
        {onCancel ? (
          <Button kind="plain" label={COPY.cancel} testID="backup-cancel" onPress={() => !running.current && onCancel()} />
        ) : (
          <Button
            kind="plain"
            label={COPY.notNow}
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
    </Screen>
  );
}

function SomewhereElse({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return (
    <View style={styles.withNote}>
      <Button kind="secondary" label={COPY.saveSomewhereElse} busy={busy} onPress={onPress} testID="backup-somewhere-else" />
      <Text variant="caption" color={colors.subtle} testID="backup-warning">
        {COPY.somewhereElseWarning}
      </Text>
    </View>
  );
}

/** Copy and Done only: no share sheet, which could send the key to someone else. */
export function CopyAndDone({ messagesKey, onDone }: { messagesKey: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.actions}>
      <Button
        kind="secondary"
        label={copied ? COPY.copied : COPY.copy}
        testID="backup-copy"
        onPress={async () => {
          await copyKey(messagesKey);
          setCopied(true);
        }}
      />
      <Button label={COPY.done} onPress={onDone} testID="backup-done" />
    </View>
  );
}

function Restore({ viewer, onRestored, onStartFresh }: { viewer: Viewer; onRestored: () => void; onStartFresh: () => void }) {
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  async function restore() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await backend.restoreBackup(viewer, typed);
      if (result.ok) {
        onRestored();
        return;
      }
      if (result.why === "wrong_key") setError(COPY.wrongKey);
      else if (result.why === "wait") setError(waitMessage(formatEventTime(result.until, viewer.timeZone)));
      else setError(result.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={styles.block} testID="backup-restore">
        <Text variant="title" accessibilityRole="header">
          {COPY.restoreTitle}
        </Text>
        <Text variant="body" color={colors.subtle}>
          {COPY.restoreBody}
        </Text>
      </View>
      <Field
        label={COPY.keyLabel}
        value={typed}
        onChangeText={(text) => {
          setTyped(text);
          setError(null);
        }}
        // A password field for the web app's host, so the password app offers the saved key above the keyboard.
        textContentType="password"
        autoComplete="current-password"
        secureTextEntry={!shown}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={restore}
        error={error}
        testID="backup-key-field"
      />
      <Button kind="plain" label={shown ? COPY.hideKey : COPY.showKey} onPress={() => setShown((s) => !s)} testID="backup-show-key" />
      {busy ? (
        <Text variant="callout" color={colors.subtle} accessibilityLiveRegion="polite">
          {COPY.restoring}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button label={COPY.restore} busy={busy} disabled={typed.trim() === ""} onPress={restore} testID="backup-restore-button" />
        <Button kind="plain" label={COPY.startFresh} disabled={busy} onPress={onStartFresh} testID="backup-start-fresh-open" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  actions: { gap: space.md },
  withNote: { gap: space.sm },
});
