import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

const MAX_LENGTH = 2000;

export default function AddPrayerRequest() {
  const { group } = useGroup();
  const router = useRouter();
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post() {
    const text = body.trim();
    if (!text) {
      setError("Write your request first.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await backend.addPrayerRequest(group.groupId, text, anonymous);
    setBusy(false);
    if (result.ok) router.back();
    else setError(result.message);
  }

  return (
    <>
      <Stack.Screen options={{ title: "Share a request", headerLargeTitleEnabled: false, presentation: "modal" }} />
      <Screen>
        <Field
          label="Request"
          value={body}
          onChangeText={setBody}
          multiline
          maxLength={MAX_LENGTH}
          autoFocus
          error={error}
          hint={`Shared with ${group.name}.`}
        />
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text variant="bodyStrong">Share anonymously</Text>
            <Text variant="caption" color={colors.muted}>
              Your name is hidden — only the request is shown.
            </Text>
          </View>
          <Switch
            value={anonymous}
            onValueChange={setAnonymous}
            trackColor={{ true: colors.clay }}
            accessibilityLabel="Share anonymously"
          />
        </View>
        <Button label="Post request" busy={busy} onPress={post} />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  switchText: { flex: 1, gap: 2 },
});
