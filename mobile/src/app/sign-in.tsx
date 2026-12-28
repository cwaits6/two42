import { Image } from "expo-image";
import { Link } from "expo-router";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PASSKEY_COPY, PASSKEY_ICON } from "@/screens/passkeys/passkeyCopy";
import { usePasskeysReady } from "@/screens/passkeys/usePasskeysReady";
import { session } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useScheme } from "@/theme/useScheme";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { KeyboardSpace } from "@/ui/KeyboardSpace";
import { Text } from "@/ui/Text";

export default function SignIn() {
  const colors = useColors();
  const { scheme } = useScheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passkeys = usePasskeysReady();
  const [usingPasskey, setUsingPasskey] = useState(false);
  const passwordField = useRef<TextInputInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  async function withPasskey() {
    setUsingPasskey(true);
    const result = await session.signInWithPasskey();
    setUsingPasskey(false);
    // Cancelling leaves the page as it was, an earlier message included.
    if (!result.ok && result.message) setError(result.message);
  }

  async function submit() {
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await session.signIn(email, password);
    setBusy(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.paper }]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.page, { backgroundColor: colors.paper }]}>
        <KeyboardSpace scroll={scroll}>
          <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.form}>
              <Image
                source={scheme === "dark" ? require("../../assets/wordmark-dark.svg") : require("../../assets/wordmark.svg")}
                style={styles.wordmark}
                contentFit="contain"
                accessibilityLabel="two42"
              />
              <Text variant="largeTitle">Sign in</Text>
              <Field
                label="Email"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="username"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => passwordField.current?.focus()}
                testID="sign-in-email"
              />
              <Field
                ref={passwordField}
                label="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={submit}
                testID="sign-in-password"
              />
              {error ? (
                <Text variant="callout" color={colors.danger} accessibilityLiveRegion="polite" accessibilityRole="alert">
                  {error}
                </Text>
              ) : null}
              <Button label="Sign in" busy={busy} disabled={usingPasskey} onPress={submit} testID="sign-in-submit" />
              {passkeys?.on && passkeys.can ? (
                <View style={styles.passkey}>
                  <Button
                    kind="secondary"
                    label={PASSKEY_COPY.signIn}
                    icon={PASSKEY_ICON}
                    busy={usingPasskey}
                    disabled={busy}
                    onPress={withPasskey}
                    testID="sign-in-passkey"
                  />
                  <Text variant="callout" color={colors.muted}>
                    {PASSKEY_COPY.none}
                  </Text>
                </View>
              ) : null}
              <Link href="/forgot-password" style={styles.link}>
                <Text variant="bodyStrong" color={colors.clayText}>
                  Forgot your password?
                </Text>
              </Link>
              <Text variant="callout" color={colors.muted}>
                No account yet? Use an invite link. Group invite: enter your name and email, and we’ll email you a link
                to set up your account. Household invite: ask for an account, and a church admin emails you that link
                once they approve it.
              </Text>
              <View style={styles.footer}>
                <Button kind="plain" label="Privacy" onPress={() => openWeb("/privacy")} />
                <Button kind="plain" label="Terms" onPress={() => openWeb("/terms")} />
              </View>
            </View>
          </ScrollView>
        </KeyboardSpace>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: space.xl },
  form: { gap: space.lg, width: "100%", maxWidth: 440, alignSelf: "center" },
  wordmark: { width: 132, height: 44 },
  passkey: { gap: space.sm },
  link: { minHeight: MIN_TARGET, paddingVertical: space.md, alignSelf: "center" },
  footer: { flexDirection: "row", justifyContent: "center", gap: space.md },
});
