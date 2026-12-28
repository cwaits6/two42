import { useState } from "react";

import { MIN_PASSWORD_LENGTH } from "@/auth/session";
import { DeletePasskeysOffer } from "@/screens/passkeys/DeletePasskeysOffer";
import { session } from "@/services";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function UpdatePassword() {
  const colors = useColors();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await session.updatePassword(password, confirm);
    // On success the button stays busy until the app opens the member's group, or asks about their passkeys.
    if (result.ok) return setSaved(true);
    setBusy(false);
    setError(result.message);
  }

  return (
    <Screen>
      <Text variant="body" color={colors.subtle}>
        Pick something you’ll remember.
      </Text>
      <Field
        label="New password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
      />
      <Field
        label="Confirm password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={save}
        error={error}
      />
      <Button label="Save password" busy={busy} onPress={save} />
      {saved ? <DeletePasskeysOffer onDone={() => session.finishRecovery()} /> : null}
    </Screen>
  );
}
