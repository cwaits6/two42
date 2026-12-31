import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { backend, session } from "@/services";
import { MIN_PASSWORD_LENGTH, passwordFieldErrors, type PasswordFieldErrors } from "@/shared/passwordRules";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, type } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useStacked } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { AccountAgeNotice, FormError, InvalidLink, LinkHeading, SignInInstead, useMounted, useSignedIn } from "./LinkParts";

const ROUTE = "/setup-account";
const TITLE = "Set up your account";
// One wording for every dead link, as on the web: a used link looks the same as an unknown one.
const INVALID_HELP = "If you already set up your account, sign in. Otherwise ask your church admin for a new link.";

type Done = "set_up" | "signed_up";

const PASSWORD_RULE = `At least ${MIN_PASSWORD_LENGTH} characters`;
const ACCOUNT_EXISTS = "An account already uses this email.";

/** The account setup link from an invite email: choose a password, then sign in with it. */
export function SetupAccount({ token }: { token: string | null }) {
  const router = useRouter();
  const signedIn = useSignedIn();
  const { state, reload } = useLoad(
    async () => (token ? backend.verifySetupLink(token) : ({ kind: "invalid" } as const)),
    [token],
    ROUTE,
  );
  const [done, setDone] = useState<Done | null>(null);
  const [invalid, setInvalid] = useState(false);

  // A used link set up an account; someone signed in on this phone belongs at Home.
  const used = state.status === "ready" && (state.data.kind === "set_up" || state.data.kind === "invalid");
  useEffect(() => {
    if (used && signedIn && !done) router.replace("/");
  }, [used, signedIn, done, router]);

  if (state.status === "loading") return <Loading rows={1} label="Loading your signup link" />;
  if (state.status === "failed") return <Failed what="this signup link" reference={state.reference} onRetry={reload} />;
  const link = state.data;
  if (link.kind === "failed") return <Failed what="this signup link" reference={link.reference} onRetry={reload} />;
  if (link.kind === "invalid" || invalid) return <InvalidLink help={INVALID_HELP} />;
  if (link.kind === "refused") {
    return (
      <>
        <LinkHeading title={TITLE} />
        <FormError message={link.message} />
      </>
    );
  }
  if (link.kind === "set_up" || done) return <SignInNext done={done ?? "set_up"} />;

  return (
    <SetupForm
      token={token!}
      email={link.email}
      shareWith={link.shareWith}
      onDone={setDone}
      onInvalid={() => setInvalid(true)}
    />
  );
}

function SignInNext({ done }: { done: Done }) {
  const router = useRouter();
  const signedIn = useSignedIn();
  return (
    <>
      <LinkHeading
        title={done === "set_up" ? "Your account is already set up" : "Your account is set up"}
        kicker={done === "set_up" ? "Sign in with your email and password." : "Sign in to continue."}
      />
      <Button
        label="Sign in"
        onPress={() => router.replace(signedIn ? "/" : "/sign-in")}
        testID="setup-sign-in"
      />
    </>
  );
}

function SetupForm({
  token,
  email,
  shareWith,
  onDone,
  onInvalid,
}: {
  token: string;
  email: string;
  shareWith: string | null;
  onDone: (done: Done) => void;
  onInvalid: () => void;
}) {
  const router = useRouter();
  const mounted = useMounted();
  // Android cuts off a placeholder wider than its box, so large text puts the rule under it, where it wraps.
  const ruleBelow = useStacked() && Platform.OS === "android";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [share, setShare] = useState(false);
  const [errors, setErrors] = useState<PasswordFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The keyboard's done key bypasses the busy button.
  const pending = useRef(false);

  async function submit() {
    if (pending.current) return;
    pending.current = true;
    try {
      await createAccount();
    } finally {
      pending.current = false;
    }
  }

  async function createAccount() {
    setFormError(null);
    const found = passwordFieldErrors(password, confirm);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    const result = await backend.setUpAccount(token, password, shareWith ? share : null);
    // Someone who opened another link meanwhile keeps the account but is not signed in or moved from that link.
    if (!mounted.current) return;
    if (!result.ok) {
      setBusy(false);
      if (result.kind === "password") setErrors({ password: result.message });
      else if (result.kind === "set_up") onDone("set_up");
      else if (result.kind === "account_exists") setFormError(ACCOUNT_EXISTS);
      else if (result.kind === "invalid") onInvalid();
      else setFormError(result.message);
      return;
    }
    const signIn = await session.signIn(email, password);
    if (!mounted.current) return;
    setBusy(false);
    if (!signIn.ok) {
      onDone("signed_up");
      return;
    }
    // Signed in, the app opens first-time setup or Home on its own.
    router.replace("/");
  }

  return (
    <>
      <LinkHeading title={TITLE} kicker="Choose a password to sign in with from now on." />
      <Field label="Email" value={email} editable={false} whole />
      <Field
        label="Password"
        value={password}
        onChangeText={(value) => {
          setPassword(value);
          setErrors((prev) => ({ ...prev, password: undefined }));
        }}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        {...(ruleBelow ? { hint: PASSWORD_RULE } : { placeholder: PASSWORD_RULE })}
        error={errors.password}
        testID="setup-password"
      />
      <Field
        label="Confirm password"
        value={confirm}
        onChangeText={(value) => {
          setConfirm(value);
          setErrors((prev) => ({ ...prev, confirmPassword: undefined }));
        }}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={submit}
        error={errors.confirmPassword}
        testID="setup-confirm"
      />
      {shareWith ? (
        <SwitchRow
          label={`Share my details with ${shareWith}'s office`}
          detail="Sends your name, email and phone to the church office once, so they can add you to the church's records."
          value={share}
          onChange={setShare}
        />
      ) : null}
      <FormError message={formError} />
      {formError === ACCOUNT_EXISTS ? <SignInInstead /> : null}
      <AccountAgeNotice />
      <AgreeToTerms />
      <Button label={busy ? "Creating account…" : "Create account"} busy={busy} onPress={submit} testID="setup-create" />
    </>
  );
}

const AGREE_LEAD = "By creating an account, you agree to the";
// About a space's width at the callout size, so the gap between words grows with the text.
const SPACE_EM = 0.28;
const MAX_SCALE = 2;

/**
 * The agreement above Create account. Each word is its own Text so the sentence wraps around links
 * that are 44pt targets; VoiceOver reads each run of plain words once, on its first word.
 */
function AgreeToTerms() {
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const gap = Math.round(type.callout.fontSize * SPACE_EM * Math.min(fontScale, MAX_SCALE));
  return (
    <View style={[styles.agree, { columnGap: gap }]} testID="setup-agree">
      <Words text={AGREE_LEAD} />
      <TermsLink label="Terms" path="/terms" testID="setup-terms" />
      <Words text="and" />
      <View style={styles.last}>
        <TermsLink label="Privacy Policy" path="/privacy" testID="setup-privacy" />
        <Text variant="callout" color={colors.subtle}>
          .
        </Text>
      </View>
    </View>
  );
}

function Words({ text }: { text: string }) {
  const colors = useColors();
  return text.split(" ").map((word, i) => (
    <Text
      key={i}
      variant="callout"
      color={colors.subtle}
      accessibilityLabel={i === 0 ? text : undefined}
      accessibilityElementsHidden={i > 0}
      importantForAccessibility={i > 0 ? "no-hide-descendants" : undefined}
    >
      {word}
    </Text>
  ));
}

function TermsLink({ label, path, testID }: { label: string; path: string; testID: string }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void openWeb(path)}
      style={({ pressed }) => [styles.link, pressed && { opacity: 0.7 }]}
      testID={testID}
    >
      <Text variant="callout" color={colors.clayText} style={styles.linkText}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  agree: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  last: { flexDirection: "row", alignItems: "center" },
  link: { minHeight: MIN_TARGET, minWidth: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  linkText: { fontFamily: type.bodyStrong.fontFamily, textDecorationLine: "underline" },
});
