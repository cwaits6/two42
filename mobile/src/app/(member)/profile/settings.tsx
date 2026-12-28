import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";

import {
  accountMessages,
  emailHint,
  passwordHint,
  type PasswordErrors,
  type PasswordField,
  type ResetNotice,
} from "@/auth/account";
import { useViewer } from "@/member/MemberContext";
import { DeletePasskeysOffer } from "@/screens/passkeys/DeletePasskeysOffer";
import { PASSKEY_COPY } from "@/screens/passkeys/passkeyCopy";
import { settingsNotice } from "@/screens/account/settingsNotice";
import { BACKUP_COPY } from "@/screens/messages/backup/copy";
import { useMessagesEnabled } from "@/screens/messages/messagesState";
import { shareDataFile } from "@/screens/account/shareDataFile";
import { usePasskeysReady } from "@/screens/passkeys/usePasskeysReady";
import { account, backend, session } from "@/services";
import { DOWNLOAD_COVERS, DOWNLOAD_LEAVES_OUT } from "@/shared/deletionCopy";
import { failureMessage } from "@/shared/errorCopy";
import { useStore } from "@/shared/store";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { APPEARANCES } from "@/theme/appearance";
import { appearance } from "@/theme/appearanceChoice";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

type Panel = "none" | "password" | "email";

const FIELD_ORDER: PasswordField[] = ["current", "next", "confirm"];

export default function Settings() {
  const { state, reload, refresh, refreshing, readNow, stale } = useKeptLoad("signInEmail", () => account.signInEmail(), [], "/settings");
  // `opened` counts openings, so a save from a form that was cancelled and reopened cannot close the new one.
  const [{ panel, opened }, setOpen] = useState<{ panel: Panel; opened: number }>({ panel: "none", opened: 0 });
  // Whether the read made for an opening landed: a form checks the password against the address as it is now.
  const [read, setRead] = useState<{ opened: number; landed: boolean } | null>(null);
  const answered = read?.opened === opened ? read : null;
  const [done, setDone] = useState<string | null>(null);
  const viewer = useViewer();
  const router = useRouter();
  const appearanceChoice = useStore(appearance);
  const [downloading, setDownloading] = useState(false);
  const [dataFailure, setDataFailure] = useState<string | null>(null);
  const downloadRunning = useRef(false);
  const passkeys = usePasskeysReady();
  // Counts password changes, so each one asks about the passkeys again.
  const [changed, setChanged] = useState({ count: 0, asking: false });
  const messagesOn = useMessagesEnabled(viewer);

  useFocusEffect(
    useCallback(() => {
      const left = settingsNotice.take();
      if (left) setDone(left);
    }, []),
  );

  async function download() {
    if (downloadRunning.current) return;
    downloadRunning.current = true;
    setDataFailure(null);
    setDownloading(true);
    const startedAs = viewer.userId;
    try {
      const result = await backend.exportOwnData();
      const stillOwner = () => {
        const now = session.get();
        return now.status === "signedIn" && now.userId === startedAs;
      };
      // A member who signed out while it downloaded never has their data offered to whoever holds the phone next.
      if (!stillOwner()) return;
      if (!result.ok) setDataFailure(result.message);
      else if (!(await shareDataFile(result.json, undefined, stillOwner))) setDataFailure(failureMessage("download your data"));
    } finally {
      downloadRunning.current = false;
      setDownloading(false);
    }
  }

  function toggle(target: Exclude<Panel, "none">) {
    setDone(null);
    if (panel === target) return close();
    setOpen({ panel: target, opened: opened + 1 });
    void readFor(opened + 1);
  }

  async function readFor(opening: number) {
    setRead(null);
    const landed = await readNow();
    // An earlier opening's answer says nothing about a later one.
    setRead((held) => (held && held.opened > opening ? held : { opened: opening, landed }));
  }

  const close = () => setOpen((open) => ({ ...open, panel: "none" }));

  // A save that lands after the member opened another form leaves that form and its draft open.
  function finish(from: Exclude<Panel, "none">, instance: number, message: string) {
    setOpen((open) => (open.panel === from && open.opened === instance ? { ...open, panel: "none" } : open));
    setDone(message);
  }

  return (
    <>
      <Stack.Screen options={{ title: "Settings" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={1} label="Loading your sign-in details" /> : null}
        {state.status === "failed" ? (
          <Failed what="your sign-in details" reference={state.reference} onRetry={reload} />
        ) : null}
        {done ? (
          <Text variant="bodyStrong" accessibilityRole="alert" testID="settings-notice">
            {done}
          </Text>
        ) : null}
        {changed.asking ? (
          <DeletePasskeysOffer key={changed.count} onDone={() => setChanged((now) => ({ ...now, asking: false }))} />
        ) : null}
        {state.status === "ready" ? (
          <>
            <Card style={styles.card}>
              <Text variant="heading">Sign-in and security</Text>
              <Text variant="body" color={colors.subtle}>
                You’re signed in as <Text variant="bodyStrong">{state.data}</Text>
              </Text>
            </Card>
            <RowGroup>
              <Row label="Change password" expanded={panel === "password"} onPress={() => toggle("password")} testID="change-password" />
              <Row label="Change email" expanded={panel === "email"} onPress={() => toggle("email")} testID="change-email" />
              {passkeys?.on ? (
                <Row
                  label={PASSKEY_COPY.title}
                  testID="open-passkeys"
                  onPress={() => {
                    setDone(null);
                    router.push("/profile/passkeys" as Href);
                  }}
                />
              ) : null}
            </RowGroup>
            {panel !== "none" ? (
              <Card style={styles.card}>
                {!answered ? <Loading rows={1} label="Loading your sign-in details" /> : null}
                {answered?.landed === false ? (
                  <Failed what="your sign-in details" reference={stale ?? ""} onRetry={() => void readFor(opened)} />
                ) : null}
                {panel === "password" && answered?.landed ? (
                  <PasswordForm
                    signInEmail={state.data}
                    onCancel={close}
                    onDone={() => {
                      finish("password", opened, accountMessages.passwordChanged);
                      setChanged(({ count }) => ({ count: count + 1, asking: true }));
                    }}
                  />
                ) : null}
                {panel === "email" && answered?.landed ? (
                  <EmailForm
                    signInEmail={state.data}
                    onCancel={close}
                    onDone={() => finish("email", opened, accountMessages.emailLinksSent)}
                  />
                ) : null}
              </Card>
            ) : null}
          </>
        ) : null}
        <Card style={styles.card} testID="appearance">
          <Text variant="heading">Appearance</Text>
          <Text variant="body" color={colors.subtle}>
            System follows this phone’s Light or Dark setting.
          </Text>
          <Segmented
            options={[...APPEARANCES]}
            value={appearanceChoice}
            onChange={(choice) => void appearance.choose(choice)}
          />
        </Card>
        {viewer.role !== "pending" ? (
          <Card style={styles.card}>
            <Text variant="heading">Feedback</Text>
            <Text variant="body" color={colors.subtle}>
              Spotted a problem, or have an idea to make the app better? Tell us here.
            </Text>
            <AdaptiveRow style={styles.actions}>
              <Button
                kind="secondary"
                label="Send feedback"
                testID="send-feedback"
                onPress={() => {
                  setDone(null);
                  router.push("/profile/feedback" as Href);
                }}
              />
            </AdaptiveRow>
          </Card>
        ) : null}
        {viewer.role !== "pending" ? (
          <RowGroup>
            <Row
              label="Blocked people"
              onPress={() => {
                setDone(null);
                router.push("/profile/blocked-people" as Href);
              }}
              testID="open-blocked-people"
            />
          </RowGroup>
        ) : null}
        {messagesOn && viewer.role !== "pending" ? (
          <Card style={styles.card} testID="messages-settings">
            <Text variant="heading">Messages</Text>
            <Text variant="body" color={colors.subtle}>
              Save the conversations this phone can open to a file. Your phone opens them itself, and the file goes only where you share it.
            </Text>
            <Text variant="body" color={colors.subtle}>
              {BACKUP_COPY.settingsHelp}
            </Text>
            <AdaptiveRow style={styles.actions}>
              <Button
                kind="secondary"
                label={BACKUP_COPY.settingsTitle}
                testID="open-messages-backup"
                onPress={() => {
                  setDone(null);
                  router.push("/profile/messages-backup" as Href);
                }}
              />
              <Button
                kind="secondary"
                label="Export my messages"
                testID="open-export-messages"
                onPress={() => {
                  setDone(null);
                  router.push("/profile/export-messages" as Href);
                }}
              />
            </AdaptiveRow>
          </Card>
        ) : null}
        <Card style={styles.card}>
          <Text variant="heading">Your data</Text>
          <Text variant="body" color={colors.subtle}>
            {`Download a copy of your data, or delete your account. ${DOWNLOAD_COVERS} ${DOWNLOAD_LEAVES_OUT}`}
          </Text>
          {dataFailure ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert">
              {dataFailure}
            </Text>
          ) : null}
          <AdaptiveRow style={styles.actions}>
            <Button
              kind="secondary"
              label={downloading ? "Downloading…" : "Download my data"}
              busy={downloading}
              testID="download-my-data"
              onPress={() => void download()}
            />
            <Button
              kind="danger"
              label="Delete my account"
              testID="delete-my-account"
              onPress={() => router.push("/profile/delete-account" as Href)}
            />
          </AdaptiveRow>
        </Card>
      </Screen>
    </>
  );
}

function PasswordForm({ signInEmail, onCancel, onDone }: { signInEmail: string; onCancel: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors>({});
  // An object, so a second save with the same first error still refocuses.
  const [focus, setFocus] = useState<{ field: PasswordField } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<ResetNotice | null>(null);
  const currentRef = useRef<TextInputInstance>(null);
  const nextRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  useEffect(() => {
    if (!focus) return;
    const refs = { current: currentRef, next: nextRef, confirm: confirmRef };
    refs[focus.field].current?.focus();
  }, [focus]);

  function report(found: PasswordErrors) {
    setErrors(found);
    const first = FIELD_ORDER.find((field) => found[field]);
    if (first) setFocus({ field: first });
  }

  const edit = (field: PasswordField, set: (value: string) => void) => (value: string) => {
    set(value);
    // The confirmation's error depends on the new password too.
    const cleared: PasswordField[] = field === "next" ? ["next", "confirm"] : [field];
    setErrors((shown) => {
      if (!cleared.some((f) => f in shown)) return shown;
      const rest = { ...shown };
      for (const f of cleared) delete rest[f];
      return rest;
    });
  };

  async function sendResetLink() {
    setResetBusy(true);
    setResetNotice(null);
    setResetNotice(await account.sendResetLink(signInEmail));
    setResetBusy(false);
  }

  async function save() {
    setFailure(null);
    setBusy(true);
    const result = await account.changePassword(signInEmail, current, next, confirm);
    setBusy(false);
    if (result.ok) onDone();
    else if ("errors" in result) report(result.errors);
    else setFailure(result.message);
  }

  const secret = { secureTextEntry: !show, autoCapitalize: "none", autoCorrect: false } as const;

  return (
    <View style={styles.form}>
      <Field
        ref={currentRef}
        label="Current password"
        value={current}
        onChangeText={edit("current", setCurrent)}
        autoComplete="current-password"
        textContentType="password"
        error={errors.current}
        {...secret}
      />
      <View style={styles.reset}>
        <Text variant="body" color={colors.subtle}>
          Can’t remember it?
        </Text>
        <Button
          kind="plain"
          label="We’ll email you a link to reset it."
          busy={resetBusy}
          onPress={sendResetLink}
          style={styles.inlineButton}
        />
        {resetNotice ? (
          <Text
            variant={resetNotice.kind === "sent" ? "bodyStrong" : "body"}
            color={resetNotice.kind === "notSent" ? colors.danger : colors.espresso}
            accessibilityRole="alert"
          >
            {resetNotice.text}
          </Text>
        ) : null}
      </View>
      <Field
        ref={nextRef}
        label="New password"
        value={next}
        onChangeText={edit("next", setNext)}
        autoComplete="new-password"
        textContentType="newPassword"
        hint={passwordHint}
        error={errors.next}
        {...secret}
      />
      <Field
        ref={confirmRef}
        label="Type your new password again"
        value={confirm}
        onChangeText={edit("confirm", setConfirm)}
        autoComplete="new-password"
        textContentType="newPassword"
        error={errors.confirm}
        {...secret}
      />
      <Button kind="plain" label={show ? "Hide passwords" : "Show passwords"} onPress={() => setShow((s) => !s)} style={styles.inlineButton} />
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <AdaptiveRow style={styles.actions}>
        <Button label="Save password" busy={busy} onPress={save} />
        <Button kind="secondary" label="Cancel" onPress={onCancel} />
      </AdaptiveRow>
    </View>
  );
}

function EmailForm({ signInEmail, onCancel, onDone }: { signInEmail: string; onCancel: () => void; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInputInstance>(null);

  const sending = useRef(false);

  async function send() {
    // The keyboard's send key stays live while the button shows busy.
    if (sending.current) return;
    sending.current = true;
    setFailure(null);
    setBusy(true);
    let result;
    try {
      result = await account.changeEmail(signInEmail, email);
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (result.ok) onDone();
    else if ("error" in result) {
      setError(result.error);
      input.current?.focus();
    } else setFailure(result.message);
  }

  return (
    <View style={styles.form}>
      <Field
        ref={input}
        label="New email address"
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          setError(null);
        }}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="send"
        onSubmitEditing={send}
        hint={emailHint}
        error={error}
      />
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <AdaptiveRow style={styles.actions}>
        <Button label="Send confirmation links" busy={busy} onPress={send} />
        <Button kind="secondary" label="Cancel" onPress={onCancel} />
      </AdaptiveRow>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  actions: { gap: space.sm, flexWrap: "wrap" },
  form: {
    gap: space.lg,
    marginTop: space.sm,
    paddingTop: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  reset: { gap: space.xs, alignItems: "flex-start" },
  inlineButton: { alignSelf: "flex-start", paddingHorizontal: 0 },
});
