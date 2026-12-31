import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { session } from "@/services";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function ForgotPassword() {
  const colors = useColors();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  async function send(address: string): Promise<boolean> {
    if (!address.trim()) {
      setError("Enter your email.");
      return false;
    }
    setBusy(true);
    setError(null);
    const result = await session.sendPasswordReset(address);
    setBusy(false);
    if (result.ok) setSentTo(address.trim());
    else setError(result.message);
    return result.ok;
  }

  async function sendAgain(address: string) {
    setResent(false);
    setResent(await send(address));
  }

  if (sentTo) {
    return (
      <Screen>
        <Text variant="title">Check your email</Text>
        <Text variant="body" color={colors.subtle}>
          {`If an account uses ${sentTo}, a link to choose a new password is on its way. It can take a few minutes, and may land in spam. Open the link on this phone.`}
        </Text>
        <Button kind="secondary" label="Send again" busy={busy} onPress={() => sendAgain(sentTo)} />
        {resent ? (
          <Text variant="callout" color={colors.subtle} accessibilityRole="alert">
            If an account uses this email, another link is on its way.
          </Text>
        ) : null}
        {error ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <Button kind="plain" label="Back to sign in" onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Text variant="body" color={colors.subtle}>
        Enter your email and we’ll send you a link to choose a new password.
      </Text>
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        returnKeyType="send"
        onSubmitEditing={() => send(email)}
        error={error}
      />
      <View style={styles.actions}>
        <Button label="Send link" busy={busy} onPress={() => send(email)} />
        <Button kind="plain" label="Remembered it? Sign in" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.sm },
});
