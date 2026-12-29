import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View, type HostInstance } from "react-native";

import type { Viewer } from "@/data/types";
import { formatEventTime } from "@/shared/zone";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { addByHandSteps, BACKUP_COPY as COPY, passwordAppNote, waitMessage } from "./copy";
import { copyKey, keyAccount, keyHost, saveToPasswordApp, shareKey } from "./keepKey";
import { KeyGroups } from "./KeyGroups";

type Step = "offer" | "ask" | "saved" | "notSaved" | "otherWays" | "writeDown" | "restore" | "startFresh";

const COPIED_MS = 2000;
// VoiceOver settles on the new page, or comes back from a system sheet, before it can be moved.
const FOCUS_DELAY_MS = 600;
// Longer than the gap in a double tap, so its second tap can't choose from the page that just appeared.
export const ARRIVING_MS = 400;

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
  // `moved` once a step has changed: the first page's focus is the screen's own.
  const [{ step, moved }, setPage] = useState<{ step: Step; moved: boolean }>({
    step: prompt === "restore" ? "restore" : "offer",
    moved: false,
  });
  // Whether the last try to keep the key ended with no save sheet.
  const [noSheet, setNoSheet] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Set before the first await, so a second tap can't start while the first is still running.
  const running = useRef(false);

  function setStep(next: Step) {
    setFailure(null);
    setPage({ step: next, moved: true });
  }

  /** Runs one choice at a time: Not now, Start fresh, or a way to keep the key. */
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

  const toPasswordApp = () =>
    withKey("password", async (made) => {
      const outcome = await saveToPasswordApp(viewer, made);
      setNoSheet(outcome === "failed");
      setStep(outcome === "saved" ? "saved" : outcome === "asked" ? "ask" : "notSaved");
    });
  const somewhereElse = () =>
    withKey("share", async (made) => {
      if (await shareKey(made)) {
        onDone();
        return;
      }
      setNoSheet(false);
      setStep("notSaved");
    });

  if (step === "restore") {
    return <Restore viewer={viewer} focus={moved} onRestored={onDone} onStartFresh={() => setStep("startFresh")} />;
  }

  if (step === "startFresh") {
    return (
      <Page key={step} testID="backup-start-fresh" title={COPY.startFreshTitle} body={COPY.startFreshBody} focus={moved}>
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
                  setStep("offer");
                } catch {
                  setFailure(COPY.notStartedFresh);
                }
              })
            }
          />
          <Button kind="plain" label={COPY.back} disabled={busy !== null} onPress={() => setStep("restore")} />
        </View>
      </Page>
    );
  }

  if (step === "ask" && key) {
    return (
      <Page key={step} testID="backup-ask" title={COPY.askTitle} body={COPY.askBody} focus={moved}>
        {/* An entry for an older key has the same name: only the key itself tells them apart. */}
        <KeyGroups messagesKey={key} />
        <View style={styles.actions} testID="backup-ask-buttons">
          <Button label={COPY.askYes} onPress={onDone} testID="backup-ask-yes" />
          <Button kind="secondary" label={COPY.askNo} onPress={() => setStep("notSaved")} testID="backup-ask-no" />
        </View>
      </Page>
    );
  }

  if (step === "saved") {
    return (
      <Page key={step} testID="backup-saved" title={COPY.savedTitle} body={COPY.savedBody} focus={moved}>
        <Button label={COPY.done} onPress={onDone} testID="backup-done" />
      </Page>
    );
  }

  if (step === "notSaved" && key) {
    return (
      <Page
        key={step}
        testID="backup-not-saved"
        title={COPY.notSavedTitle}
        body={noSheet ? COPY.noSheetBody : COPY.notSavedBody}
        focus={moved}
      >
        <AddByHand account={keyAccount(viewer)} messagesKey={key} onDone={onDone} onOtherWays={() => setStep("otherWays")} />
      </Page>
    );
  }

  if (step === "otherWays") {
    return (
      <Page key={step} testID="backup-other-ways-page" title={COPY.otherWaysTitle} body={COPY.newKeyBody} focus={moved}>
        <Failure message={failure} />
        <View style={styles.actions}>
          <Button
            label={COPY.writeItDown}
            busy={busy === "write"}
            disabled={busy !== null}
            testID="backup-write-it-down"
            onPress={() => withKey("write", async () => setStep("writeDown"))}
          />
          <View style={styles.withNote}>
            <Button
              kind="secondary"
              label={COPY.saveSomewhereElse}
              busy={busy === "share"}
              disabled={busy !== null}
              onPress={somewhereElse}
              testID="backup-somewhere-else"
            />
            <Text variant="caption" color={colors.subtle} testID="backup-warning">
              {COPY.somewhereElseWarning}
            </Text>
          </View>
          <Button
            kind="plain"
            label={COPY.back}
            disabled={busy !== null}
            testID="backup-other-ways-back"
            // Once a key is made the offer is behind the person: its Not now would say nothing had changed.
            onPress={() => setStep(key ? "notSaved" : "offer")}
          />
        </View>
      </Page>
    );
  }

  if (step === "writeDown" && key) {
    return (
      <Page key={step} testID="backup-write-down" title={COPY.writeDownTitle} body={COPY.writeDownBody} focus={moved}>
        <WriteDown account={keyAccount(viewer)} messagesKey={key} onDone={onDone} />
      </Page>
    );
  }

  return (
    <Page key="offer" testID="backup-offer" title={title} body={onCancel ? COPY.newKeyBody : COPY.offerBody} focus={moved}>
      <Failure message={failure} />
      <View style={styles.actions}>
        <Button
          label={COPY.saveToPasswordApp}
          busy={busy === "password"}
          disabled={busy !== null}
          onPress={toPasswordApp}
          testID="backup-password-app"
        />
        <Button
          kind="secondary"
          label={COPY.otherWays}
          disabled={busy !== null}
          onPress={() => setStep("otherWays")}
          testID="backup-other-ways"
        />
        {onCancel ? (
          <Button
            kind="plain"
            label={COPY.cancel}
            disabled={busy !== null}
            testID="backup-cancel"
            onPress={() => !running.current && onCancel()}
          />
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

/**
 * One step's page. Give it a `key` of its step: every page is the same scroll view in the same
 * place, so without one the next page opens at the last one's scroll position.
 */
function Page({
  title,
  body,
  testID,
  focus,
  children,
}: {
  title: string;
  body: string;
  testID: string;
  /** Moves VoiceOver to the title, for a page that took another's place. */
  focus: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HostInstance>(null);
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setArriving(false), ARRIVING_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
    }, FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [focus]);
  return (
    <Screen>
      <View style={styles.block} testID={testID}>
        <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={title}>
          <Text variant="title">{title}</Text>
        </View>
        <Text variant="body" color={colors.subtle}>
          {body}
        </Text>
      </View>
      <View style={styles.choices} pointerEvents={arriving ? "none" : "auto"} collapsable={false} testID="backup-choices">
        {children}
      </View>
    </Screen>
  );
}

function Failure({ message }: { message: string | null }) {
  return message ? (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert">
      {message}
    </Text>
  ) : null;
}

/** Copying the key, with something to see and hear after every tap. */
function useCopyKey(messagesKey: string) {
  const [state, setState] = useState<"ready" | "copied" | "again">("ready");
  const [failed, setFailed] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("again"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    if (running.current) return;
    running.current = true;
    // Taken down first, so a second failure shows and is announced again.
    setFailed(false);
    const done = await copyKey(messagesKey);
    running.current = false;
    if (done) setState("copied");
    else setFailed(true);
    AccessibilityInfo.announceForAccessibility(done ? COPY.copied : COPY.notCopied);
  }

  return {
    copy,
    copied: state !== "ready",
    failure: failed ? COPY.notCopied : null,
    label: state === "ready" ? COPY.copy : state === "copied" ? COPY.copied : COPY.copyAgain,
    resting: state === "copied",
  };
}

/** The key and the steps for adding it to a password app without a save sheet. */
function AddByHand({
  account,
  messagesKey,
  onDone,
  onOtherWays,
}: {
  account: string;
  messagesKey: string;
  onDone: () => void;
  onOtherWays: () => void;
}) {
  const { copy, copied, failure, label, resting } = useCopyKey(messagesKey);
  return (
    <>
      <KeyGroups messagesKey={messagesKey} />
      <View style={styles.choices} testID="backup-by-hand">
        <View style={styles.block}>
          {addByHandSteps(keyHost(), account).map((step, at) => (
            <View key={step} style={styles.step} accessible>
              <Text variant="bodyStrong">{`${at + 1}.`}</Text>
              <Text variant="body" style={styles.stepText}>
                {step}
              </Text>
            </View>
          ))}
        </View>
        <Failure message={failure} />
        <View style={styles.actions}>
          {/* After a copy the two trade looks, not places, so a double tap on Copy can't land on Done. */}
          <Button kind={copied ? "secondary" : "primary"} label={label} disabled={resting} onPress={copy} testID="backup-copy" />
          <Button kind={copied ? "primary" : "secondary"} label={COPY.done} onPress={onDone} testID="backup-done" />
          <Button kind="plain" label={COPY.otherWays} onPress={onOtherWays} testID="backup-other-ways" />
        </View>
      </View>
    </>
  );
}

/** Copy and Done only: no share sheet, which could send the key to someone else. */
function WriteDown({ account, messagesKey, onDone }: { account: string; messagesKey: string; onDone: () => void }) {
  const { copy, failure, label, resting } = useCopyKey(messagesKey);
  return (
    <>
      <KeyGroups messagesKey={messagesKey} />
      <Failure message={failure} />
      <View style={styles.actions} testID="backup-write-down-buttons">
        <Button label={COPY.done} onPress={onDone} testID="backup-done" />
        <View style={styles.withNote}>
          <Button kind="secondary" label={label} disabled={resting} onPress={copy} testID="backup-copy" />
          <Text variant="caption" color={colors.subtle}>
            {passwordAppNote(keyHost(), account)}
          </Text>
        </View>
      </View>
    </>
  );
}

function Restore({
  viewer,
  focus,
  onRestored,
  onStartFresh,
}: {
  viewer: Viewer;
  focus: boolean;
  onRestored: () => void;
  onStartFresh: () => void;
}) {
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
    <Page testID="backup-restore" title={COPY.restoreTitle} body={COPY.restoreBody} focus={focus}>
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
    </Page>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  choices: { gap: space.lg },
  actions: { gap: space.md },
  withNote: { gap: space.sm },
  step: { flexDirection: "row", gap: space.sm },
  stepText: { flex: 1 },
});
