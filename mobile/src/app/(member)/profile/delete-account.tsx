import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { backend, session } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const ROUTE = "/settings/delete-account";

function CopyList({ heading, items }: { heading: string; items: string[] }) {
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">
        {heading}
      </Text>
      {items.map((item) => (
        <View key={item} style={styles.item}>
          <Text variant="body" color={colors.muted} accessible={false} importantForAccessibility="no">
            •
          </Text>
          <Text variant="body" style={styles.itemText}>
            {item}
          </Text>
        </View>
      ))}
    </Card>
  );
}

/** Says what happened, then signs this phone out once the member has read it. */
function leave(title: string, message?: string) {
  Alert.alert(title, message, [{ text: "OK", onPress: () => void session.forgetHere() }], {
    onDismiss: () => void session.forgetHere(),
  });
}

export default function DeleteAccount() {
  const { state, reload } = useLoad(() => backend.deletionReview(), [], ROUTE);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const deleting = useRef(false);
  // Signing out waits for the member to close this page's last message; the review is hidden meanwhile.
  const [left, setLeft] = useState(false);

  const review = state.status === "ready" ? state.data : null;
  const goneMessage = review?.kind === "gone" ? review.message : null;
  useEffect(() => {
    if (goneMessage) leave(goneMessage);
  }, [goneMessage]);

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    setFailure(null);
    setBusy(true);
    let result;
    try {
      result = await backend.deleteOwnAccount();
    } catch {
      // No answer is not a refusal, so the request is never sent again from here.
      result = { kind: "failed" as const, message: failureMessage("delete your account") };
    }
    if (result.kind === "failed") {
      deleting.current = false;
      setBusy(false);
      setFailure(result.message);
      return;
    }
    setLeft(true);
    if (result.kind === "gone") leave(result.message);
    else if (result.notice) leave("Account deleted", result.notice);
    else await session.forgetHere();
  }

  function confirm() {
    Alert.alert("Delete your account?", "You can't undo this.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete my account", style: "destructive", onPress: () => void remove() },
    ]);
  }

  return (
    <>
      {/* Left mid-delete, the page would sign out from under whatever screen came next. */}
      <Stack.Screen options={{ title: "Delete my account", gestureEnabled: !busy, headerBackVisible: !busy }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading what deleting your account removes" /> : null}
        {state.status === "failed" ? (
          <Failed what="what deleting your account removes" reference={state.reference} onRetry={reload} />
        ) : null}
        {review?.kind === "failed" ? (
          <Card style={styles.center}>
            <Text variant="bodyStrong" color={colors.danger} accessibilityRole="alert" style={styles.centerText}>
              {review.message}
            </Text>
            <Button kind="secondary" label="Try again" onPress={reload} />
          </Card>
        ) : null}
        {goneMessage ? (
          <Card>
            <Text variant="body">{goneMessage}</Text>
          </Card>
        ) : null}
        {review?.kind === "refused" ? (
          <Card>
            <Text variant="heading">Your account can’t be deleted yet</Text>
            <Text variant="body" testID="delete-refused">
              {review.message}
            </Text>
          </Card>
        ) : null}
        {review?.kind === "review" && !left ? (
          <>
            <View style={styles.intro}>
              <Text variant="title" accessibilityRole="header">
                {review.copy.title}
              </Text>
              <Text variant="body" color={colors.subtle}>
                {review.copy.description}
              </Text>
            </View>
            <CopyList heading="What goes" items={review.copy.goes} />
            <CopyList heading="What stays" items={review.copy.stays} />
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="delete-failure">
                {failure}
              </Text>
            ) : null}
            <Button
              kind="danger"
              label={busy ? review.copy.pendingLabel : review.copy.confirmLabel}
              busy={busy}
              testID="delete-account-confirm"
              onPress={confirm}
            />
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  intro: { gap: space.sm },
  item: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  itemText: { flex: 1 },
  center: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
  centerText: { textAlign: "center" },
});
