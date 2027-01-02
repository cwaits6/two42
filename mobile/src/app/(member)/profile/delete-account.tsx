import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { signOutNow } from "@/auth/signOutHere";
import { ReadError } from "@/data/backend";
import { useViewer } from "@/member/MemberContext";
import { backend, session } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { reactionUsage } from "@/ui/reactions/reactionUsage";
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

/**
 * Signs this phone out of the account the delete was for, and only that one: another account
 * signed in meanwhile stays. Only a confirmed deletion skips telling the server, whose push
 * registration went with the account; otherwise this is the ordinary sign-out, with its warning,
 * and their messages stay locked on this phone until the server says the account is gone.
 */
async function signOutOf(userId: string, deleted: boolean) {
  const now = session.get();
  if (now.status !== "signedIn" || now.userId !== userId) return;
  if (!deleted) {
    await signOutNow();
    return;
  }
  // What this phone kept for the account goes with it.
  await reactionUsage.forget(userId);
  await session.forgetHere();
}

/** Says what happened, then signs this phone out once the member has read it. */
function leave(userId: string, deleted: boolean, title: string, message?: string) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    void signOutOf(userId, deleted);
  };
  Alert.alert(title, message, [{ text: "OK", onPress: go }], { onDismiss: go });
}

export default function DeleteAccount() {
  const viewer = useViewer();
  // What the server said instead of a review, in place of the page's own words.
  const [refusal, setRefusal] = useState<string | null>(null);
  const { state, reload, readNow, confirmed, stale } = useKeptLoad(
    "deletionReview",
    async () => {
      setRefusal(null);
      const next = await backend.deletionReview();
      // Thrown, so the lists already on the page stay, and this answer is never kept as the review.
      if (next.kind === "failed") {
        setRefusal(next.message);
        throw new ReadError("");
      }
      return next;
    },
    [],
    ROUTE,
  );
  const failedAs = state.status === "failed" ? state.reference : stale;
  // readNow() clears `stale` as it starts, so Delete is held off until the retry has answered.
  const [retrying, setRetrying] = useState(false);
  const again = () => {
    if (state.status === "failed") return reload();
    setRetrying(true);
    void readNow().then(() => setRetrying(false));
  };
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const deleting = useRef(false);
  // Signing out waits for the member to close this page's last message; the review is hidden meanwhile.
  const [left, setLeft] = useState(false);

  const review = state.status === "ready" ? state.data : null;
  // Only what this opening read signs anyone out.
  const gone = confirmed && review?.kind === "gone" ? review : null;
  const goneMessage = gone?.message ?? null;
  const goneDeleted = gone?.deleted ?? false;
  const userId = viewer.userId;
  useEffect(() => {
    if (goneMessage) leave(userId, goneDeleted, goneMessage);
  }, [goneMessage, goneDeleted, userId]);

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    const startedAs = viewer.userId;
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
    if (result.kind === "gone") leave(startedAs, result.deleted, result.message);
    else if (result.notice) leave(startedAs, true, "Account deleted", result.notice);
    else await signOutOf(startedAs, true);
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
        {failedAs !== null && refusal ? (
          <Card style={styles.center}>
            <Text variant="bodyStrong" color={colors.danger} accessibilityRole="alert" style={styles.centerText}>
              {refusal}
            </Text>
            <Button kind="secondary" label="Try again" onPress={again} />
          </Card>
        ) : null}
        {failedAs !== null && !refusal ? (
          <Failed what="what deleting your account removes" reference={failedAs} onRetry={again} />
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
              // Agreed to only over the lists as they are now.
              disabled={!confirmed || failedAs !== null || retrying}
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
