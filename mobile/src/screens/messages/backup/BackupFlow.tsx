import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { BackupMade, Restored, UnrestoredBackup } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { formatEventTime } from "@/shared/zone";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

import { keptConversations } from "../keptConversations";

import { BACKUP_COPY as COPY, waitMessage } from "./copy";
import { KeyPage } from "./KeyPage";
import { Failure, Page } from "./Page";

type Step =
  | { at: "offer" | "newKey" | "on" | "already" | "waiting" | "startFresh" | "unseenKey" }
  /** `alone`: opened by itself, since a passkey couldn't do it. */
  | { at: "key"; key: string; stored: boolean; alone: boolean; dropped?: boolean }
  /** `found`: opened by itself, since turning on backup found one stored. */
  | { at: "restore"; found: boolean }
  | { at: "restoreKey"; alone: boolean; found: boolean }
  /** After Start fresh: asks before the backup `keyId` names is replaced. */
  | { at: "replace"; keyId: string; how: "passkey" | "key" };

const restoring = (opens: "passkey" | "key", found: boolean): Step =>
  opens === "passkey" ? { at: "restore", found } : { at: "restoreKey", alone: false, found };

function firstStep(prompt: Prompt): Step {
  if (prompt === "restore") return restoring("passkey", false);
  if (prompt === "restoreKey") return restoring("key", false);
  return { at: prompt === "remind" ? "offer" : prompt };
}

/** Pages that say what was just done: the person leaves them with Done, and nothing else takes their place. */
const DONE_PAGES: Step["at"][] = ["key", "on", "already", "waiting"];

type Prompt = "restore" | "restoreKey" | "offer" | "remind" | "newKey" | "unseenKey";

/**
 * Turning on backup, restoring one, and making a new key. Messages shows it before the list on a
 * new phone, the first time, for its one reminder, and for a new key the person hasn't kept or
 * closed; Settings shows it on a tap. `onDone` leaves.
 */
export function BackupFlow({
  viewer,
  prompt,
  passkeys = 0,
  onDone,
  onCancel,
  onHold,
  startRestore = false,
  onRestoreStarted,
}: {
  viewer: Viewer;
  prompt: Prompt;
  /** For a new key: how many passkeys open the backup it replaces. */
  passkeys?: number;
  onDone: () => void;
  /** From Settings: Cancel in place of Not now, which leaves everything as it was. */
  onCancel?: () => void;
  /** Whether a choice is running or its outcome shows, so another page may not take this one's place. */
  onHold?: (held: boolean) => void;
  /** Starts the restore by itself: the person already asked for it on Home. One that needs a key still asks for it. */
  startRestore?: boolean;
  onRestoreStarted?: () => void;
}) {
  // `moved` once a step has changed: the first page's focus is the screen's own.
  const [{ step, moved }, setPage] = useState<{ step: Step; moved: boolean }>({
    step: firstStep(prompt),
    moved: false,
  });
  // What opens the stored backup, for the pages that go back to restoring it.
  const [opens, setOpens] = useState<"passkey" | "key">(prompt === "restore" ? "passkey" : "key");
  // The last try with the passkey failed in a way that may pass, so its button says Try again.
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Set before the first await, so a second tap can't start while the first is still running.
  const running = useRef(false);
  const held = busy !== null || DONE_PAGES.includes(step.at);
  useEffect(() => {
    onHold?.(held);
    return () => onHold?.(false);
  }, [held, onHold]);

  function setStep(next: Step) {
    setFailure(null);
    setAgain(false);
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

  /** Why backup isn't on. A stored backup this phone hasn't restored is offered first, or asked about after Start fresh. */
  function notOn(made: Exclude<BackupMade, { ok: true }>, how: "passkey" | "key") {
    if (made.why === "stored") toStored(made.stored, how);
    else if (made.why === "already") setStep({ at: made.stored ? "already" : "waiting" });
    else if (made.why === "failed") setFailure(made.message);
    else setFailure(step.at === "replace" ? COPY.notReplaced : COPY.stillOff);
  }

  function toStored(stored: UnrestoredBackup, how: "passkey" | "key") {
    setOpens(stored.opens);
    setStep(stored.fresh ? { at: "replace", keyId: stored.keyId, how } : restoring(stored.opens, true));
  }

  async function withKey(alone: boolean, replacing?: string) {
    const made = await backend.turnOnBackup(viewer, "key", replacing);
    if (made.ok) setStep({ at: "key", key: made.key, stored: made.stored, alone });
    else notOn(made, "key");
  }

  async function withPasskey(replacing?: string) {
    const made = await backend.turnOnBackup(viewer, "passkey", replacing);
    if (made.ok) setStep({ at: made.stored ? "on" : "waiting" });
    else if (made.why === "needs_key") await withKey(true, replacing);
    else notOn(made, "passkey");
  }

  const turnOn = (how: "passkey" | "key", replacing?: string) =>
    once(how, () => (how === "key" ? withKey(false, replacing) : withPasskey(replacing)));

  const showKey = () =>
    once("show", async () => {
      const held = await backend.backupKey(viewer);
      if (held.ok) setStep({ at: "key", key: held.key, stored: held.stored, alone: false });
      else setFailure(held.why === "changed" ? COPY.keyChanged : COPY.noKeyHere);
    });

  // Never waited for: it can take as long as an upload, and if it fails the key is only offered again.
  const keySeen = (shown?: string) => void backend.keySeen(viewer, shown).catch(() => undefined);
  const leaveKey = (shown?: string) => {
    keySeen(shown);
    onDone();
  };

  /** Not now: the offer, or its reminder, is done with. */
  const notNow = () =>
    once("dismiss", async () => {
      // Messages opens even when the choice couldn't be kept: the offer only comes again.
      await backend.dismissBackupOffer(viewer).catch(() => undefined);
      onDone();
    });

  const newKey = () =>
    once("new", async () => {
      const made = await backend.makeNewKey(viewer);
      if (made.ok) setStep({ at: "key", key: made.key, stored: made.stored, alone: false, dropped: made.dropped });
      else if (made.why === "needs_key") setFailure(COPY.newKeyNeedsPasskey);
      else if (made.why === "try_again") setFailure(COPY.newKeyTryAgain);
      else if (made.why === "changed") setFailure(COPY.keyChanged);
      else setFailure(made.why === "failed" ? made.message : COPY.newKeyDeclined);
    });

  /** What a try that restored nothing says; a passkey that can't do it opens the key entry instead. */
  function notRestored(result: Exclude<Restored, { ok: true }>) {
    setAgain(result.why === "try_again");
    if (result.why === "needs_key") setStep({ at: "restoreKey", alone: true, found: false });
    else if (result.why === "try_again") setFailure(COPY.passkeyFailed);
    else if (result.why === "declined") setFailure(COPY.notRestored);
    else if (result.why === "wrong_key") setFailure(COPY.wrongKey);
    else if (result.why === "wait") setFailure(waitMessage(formatEventTime(result.until, viewer.timeZone)));
    else setFailure(result.message);
  }

  const restore = (how: "passkey" | "key", run: () => Promise<Restored>) =>
    once(how, async () => {
      // A restore closes the conversations it writes over, and one that fails can have closed them already.
      let closed = true;
      try {
        const result = await run();
        closed = result.ok || result.why === "failed";
        if (result.ok) onDone();
        else notRestored(result);
      } finally {
        if (closed) keptConversations.endAll();
      }
    });

  const latestRestore = useRef(() => {});
  useEffect(() => {
    latestRestore.current = () => {
      if (step.at === "restore") void restore("passkey", () => backend.restoreWithPasskey(viewer));
    };
  });
  useEffect(() => {
    if (!startRestore) return;
    onRestoreStarted?.();
    latestRestore.current();
  }, [startRestore, onRestoreStarted]);

  const startFresh = (
    <Button
      kind="plain"
      label={COPY.startFresh}
      disabled={busy !== null}
      onPress={() => setStep({ at: "startFresh" })}
      testID="backup-start-fresh-open"
    />
  );

  // From Settings, the way back without choosing. Messages has none: it asks before the list.
  const cancel = onCancel ? (
    <Button kind="plain" label={COPY.cancel} disabled={busy !== null} testID="backup-cancel" onPress={onCancel} />
  ) : null;

  switch (step.at) {
    case "unseenKey":
      return (
        <Page key="unseenKey" testID="backup-unseen-key" title={COPY.unseenTitle} body={COPY.unseenBody} focus={moved}>
          <Failure message={failure} />
          <View style={styles.actions}>
            <Button label={COPY.unseenShow} busy={busy === "show"} disabled={busy !== null} onPress={showKey} testID="backup-show-new-key" />
            <Button kind="plain" label={COPY.notNow} disabled={busy !== null} onPress={() => leaveKey()} testID="backup-not-now" />
          </View>
        </Page>
      );

    case "key":
      return (
        <KeyPage
          messagesKey={step.key}
          notices={[...(step.alone ? [COPY.keyNotice] : []), ...(step.dropped ? [COPY.newKeyDropped] : []), ...(step.stored ? [] : [COPY.waitingBody])]}
          onKept={() => keySeen(step.key)}
          onDone={() => leaveKey(step.key)}
        />
      );

    case "on":
      return (
        <Page key="on" testID="backup-on" title={COPY.onTitle} body={COPY.onBody} focus={moved}>
          <Button label={COPY.done} onPress={onDone} testID="backup-done" />
        </Page>
      );

    case "already":
      return (
        <Page key="already" testID="backup-already-on" title={COPY.onTitle} body={COPY.alreadyBody} focus={moved}>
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
          <Found shown={step.found} />
          <Failure message={failure} />
          <Restoring shown={busy !== null} />
          <View style={styles.actions}>
            <Button
              label={again ? COPY.tryAgain : COPY.restoreMine}
              busy={busy === "passkey"}
              disabled={busy !== null}
              onPress={() => restore("passkey", () => backend.restoreWithPasskey(viewer))}
              testID="backup-restore-passkey"
            />
            <Button
              kind="secondary"
              label={COPY.useKey}
              disabled={busy !== null}
              onPress={() => setStep({ at: "restoreKey", alone: false, found: false })}
              testID="backup-use-key"
            />
            {startFresh}
            {cancel}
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
          <Found shown={step.found} />
          <KeyEntry
            busy={busy === "key"}
            error={failure}
            onChange={() => setFailure(null)}
            onRestore={(typed) => restore("key", () => backend.restoreBackup(viewer, typed))}
          />
          <View style={styles.actions}>
            {opens === "passkey" ? (
              <Button kind="plain" label={COPY.back} disabled={busy !== null} onPress={() => setStep(restoring(opens, false))} testID="backup-back" />
            ) : null}
            {startFresh}
            {cancel}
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
              onPress={() => setStep(restoring(opens, false))}
              testID="backup-back"
            />
          </View>
        </Page>
      );

    case "replace":
      return (
        <Page key="replace" testID="backup-replace" title={COPY.replaceTitle} body={COPY.replaceBody} focus={moved}>
          <Failure message={failure} />
          <View style={styles.actions}>
            <Button label={COPY.restoreMine} disabled={busy !== null} onPress={() => setStep(restoring(opens, false))} testID="backup-restore-open" />
            <Button
              kind="danger"
              label={COPY.replace}
              busy={busy === "passkey" || busy === "key"}
              disabled={busy !== null}
              onPress={() => turnOn(step.how, step.keyId)}
              testID="backup-replace-confirm"
            />
            {cancel ?? <Button kind="plain" label={COPY.notNow} disabled={busy !== null} onPress={notNow} testID="backup-not-now" />}
          </View>
        </Page>
      );

    case "newKey":
      return (
        <Page
          key="newKey"
          testID="backup-new-key"
          title={COPY.newKey}
          body={passkeys > 1 ? COPY.newKeyPasskeysBody : passkeys === 1 ? COPY.newKeyPasskeyBody : COPY.newKeyBody}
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
            <Button label={COPY.turnOn} busy={busy === "passkey"} disabled={busy !== null} onPress={() => turnOn("passkey")} testID="backup-turn-on" />
            <Button
              kind="secondary"
              label={COPY.useKey}
              busy={busy === "key"}
              disabled={busy !== null}
              onPress={() => turnOn("key")}
              testID="backup-use-key"
            />
            {cancel ?? <Button kind="plain" label={COPY.notNow} disabled={busy !== null} onPress={notNow} testID="backup-not-now" />}
          </View>
        </Page>
      );
  }
}

function Found({ shown }: { shown: boolean }) {
  return shown ? <Text variant="callout">{COPY.storedNotice}</Text> : null;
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
