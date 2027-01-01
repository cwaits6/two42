import { useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { signOutNow } from "@/auth/signOutHere";
import type { SignOutChoice } from "@/data/messages/types";
import { useHoldBack } from "@/screens/churchAdmin/useHoldBack";
import { LOCK_COPY as COPY, SIGN_OUT_LINE } from "@/screens/messages/lock/copy";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

/** Says what signing out does to the person's messages on this phone, and asks before it does it. */
export function SignOut({ userId, onCancel, onBusy }: { userId: string; onCancel: () => void; onBusy: (busy: boolean) => void }) {
  const colors = useColors();
  const { state, reload, setData } = useLoad<SignOutChoice>(() => backend.signOutChoice(userId), [userId], "/sign-out");
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  useHoldBack(busy);
  const running = useRef(false);
  const choice = state.status === "ready" ? state.data : null;
  const line = choice && SIGN_OUT_LINE[choice];

  function wait(now: boolean) {
    running.current = now;
    setBusy(now);
    onBusy(now);
  }

  async function signOut() {
    if (running.current || !choice) return;
    wait(true);
    // The passcode may have been set or removed while the page was open: then it says so, and waits for another tap.
    const now = await backend.signOutChoice(userId).catch(() => null);
    if (now === null) {
      // Read again, so the page never signs out on a sentence it can't check.
      reload();
      wait(false);
      return;
    }
    if (now !== choice) {
      setData(now);
      wait(false);
      const changed = SIGN_OUT_LINE[now];
      if (changed) AccessibilityInfo.announceForAccessibility(changed);
      return;
    }
    try {
      await signOutNow({ deleteMessages: choice === "delete" || (choice === "lock" && deleting) });
    } finally {
      wait(false);
    }
  }

  return (
    <Screen>
      <Text variant="title" accessibilityRole="header">
        {COPY.signOutTitle}
      </Text>
      {state.status === "loading" ? <Loading rows={1} label="Checking your messages on this phone" /> : null}
      {state.status === "failed" ? <Failed what="your messages on this phone" reference={state.reference} onRetry={reload} /> : null}
      {line ? (
        <Text variant="body" color={colors.subtle} testID={`sign-out-${choice}`}>
          {line}
        </Text>
      ) : null}
      {choice === "lock" ? (
        <Card>
          <SwitchRow
            label={COPY.deleteChoice}
            detail={COPY.deleteHelp}
            value={deleting}
            onChange={setDeleting}
            disabled={busy}
            testID="sign-out-delete-messages"
          />
        </Card>
      ) : null}
      <View style={styles.actions}>
        <Button kind="danger" label={COPY.signOut} busy={busy} disabled={!choice} onPress={() => void signOut()} testID="sign-out-confirm" />
        <Button kind="plain" label={COPY.cancel} disabled={busy} onPress={onCancel} testID="sign-out-cancel" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ actions: { gap: space.sm } });
