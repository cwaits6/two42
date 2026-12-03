import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";

import {
  accountMessages,
  emailHint,
  passwordHint,
  type PasswordErrors,
  type PasswordField,
  type ResetNotice,
} from "@/auth/account";
import { account } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

type Panel = "none" | "password" | "email";

const FIELD_ORDER: PasswordField[] = ["current", "next", "confirm"];

export default function Settings() {
  const { state, reload, refresh, refreshing } = useLoad(() => account.signInEmail(), [], "/settings");
  // `opened` counts openings, so a save from a form that was cancelled and reopened cannot close the new one.
  const [{ panel, opened }, setOpen] = useState<{ panel: Panel; opened: number }>({ panel: "none", opened: 0 });
  const [done, setDone] = useState<string | null>(null);

  function toggle(target: Exclude<Panel, "none">) {
    setDone(null);
    setOpen((open) => (open.panel === target ? { ...open, panel: "none" } : { panel: target, opened: open.opened + 1 }));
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
        {state.status === "ready" ? (
          <>
            {done ? (
              <Text variant="bodyStrong" accessibilityRole="alert">
                {done}
              </Text>
            ) : null}
            <Card style={styles.card}>
              <Text variant="heading">Sign-in and security</Text>
              <Text variant="body" color={colors.subtle}>
                You’re signed in as <Text variant="bodyStrong">{state.data}</Text>
              </Text>
              <AdaptiveRow style={styles.actions}>
                <Button
                  kind="secondary"
                  label="Change password"
                  accessibilityState={{ expanded: panel === "password" }}
                  onPress={() => toggle("password")}
                />
                <Button
                  kind="secondary"
                  label="Change email"
                  accessibilityState={{ expanded: panel === "email" }}
                  onPress={() => toggle("email")}
                />
              </AdaptiveRow>
              {panel === "password" ? (
                <PasswordForm
                  signInEmail={state.data}
                  onCancel={close}
                  onDone={() => finish("password", opened, accountMessages.passwordChanged)}
                />
              ) : null}
              {panel === "email" ? (
                <EmailForm
                  signInEmail={state.data}
                  onCancel={close}
                  onDone={() => finish("email", opened, accountMessages.emailLinksSent)}
                />
              ) : null}
            </Card>
          </>
        ) : null}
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
