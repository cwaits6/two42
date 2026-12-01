import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { session } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function ForgotPassword() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(address: string) {
    if (!address.trim()) {
      setError("Enter your email.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await session.sendPasswordReset(address);
    setBusy(false);
    if (result.ok) setSentTo(address.trim());
    else setError(result.message);
  }

  if (sentTo) {
    return (
      <Screen>
        <Text variant="title">Check your email</Text>
        <Text variant="body" color={colors.subtle}>
          {`If an account uses ${sentTo}, a link to choose a new password is on its way. It can take a few minutes, and may land in spam. Open the link on this phone.`}
        </Text>
        <Button kind="secondary" label="Send again" busy={busy} onPress={() => send(sentTo)} />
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
