import { Stack, useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { ReadError } from "@/data/backend";
import type { MemberDeleted } from "@/data/churchAdminDeletion";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { memberNotice } from "./memberNotice";

const ROUTE = "/profile/admin/members/delete/[id]";
const MEMBERS = "/profile/admin/members" as Href;

export const deleteMemberHref = (id: string, noAccount: boolean) =>
  ({ pathname: "/profile/admin/members/delete/[id]", params: { id, ...(noAccount ? { noAccount: "1" } : {}) } }) as Href;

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

function Review({ memberId, noAccount }: { memberId: string; noAccount: boolean }) {
  const router = useRouter();
  // What the server said instead of a review, in place of the page's own words.
  const [refusal, setRefusal] = useState<string | null>(null);
  const { state, reload, readNow, confirmed, stale } = useKeptLoad(
    "memberDeletionReview",
    async () => {
      setRefusal(null);
      const next = await backend.memberDeletionReview(memberId);
      // Thrown, so the lists already on the page stay, and this answer is never kept as the review.
      if (next.kind === "failed") {
        setRefusal(next.message);
        throw new ReadError("");
      }
      return next;
    },
    [memberId],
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
  // One request at a time. A retry is only ever a fresh tap and alert: if the failed one landed after
  // all, the route answers 404 and the retry reads as already gone, never as a second delete.
  const deleting = useRef(false);
  const review = state.status === "ready" ? state.data : null;
  const title = noAccount ? "Delete member" : "Delete account";

  function finish(result: Exclude<MemberDeleted, { kind: "failed" }>) {
    if (result.kind === "gone") memberNotice.leave({ ok: false, message: result.message });
    else if (result.notice) memberNotice.leave({ ok: false, message: result.notice });
    else memberNotice.leave({ ok: true, message: "Account deleted." });
    router.dismissTo(MEMBERS);
  }

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    setFailure(null);
    setBusy(true);
    let result: MemberDeleted;
    try {
      result = await backend.deleteMember(memberId);
    } catch {
      result = { kind: "failed", message: failureMessage("delete this account", "network") };
    }
    setBusy(false);
    if (result.kind === "failed") {
      deleting.current = false;
      setFailure(result.message);
      return;
    }
    finish(result);
  }

  /** The web's title and description again, so the last tap names whose account goes. */
  function confirm(title: string, description: string, label: string) {
    Alert.alert(title, description, [
      { text: "Cancel", style: "cancel" },
      { text: label, style: "destructive", onPress: () => void remove() },
    ]);
  }

  return (
    <>
      {/* Left mid-delete, the answer would land on a page no longer there to say it. */}
      <Stack.Screen options={{ title, gestureEnabled: !busy, headerBackVisible: !busy }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading what deleting this account removes" /> : null}
        {failedAs !== null && refusal ? (
          <Card style={styles.center}>
            <Text variant="bodyStrong" color={colors.danger} accessibilityRole="alert" style={styles.centerText}>
              {refusal}
            </Text>
            <Button kind="secondary" label="Try again" onPress={again} />
          </Card>
        ) : null}
        {failedAs !== null && !refusal ? (
          <Failed what="what deleting this account removes" reference={failedAs} onRetry={again} />
        ) : null}
        {review?.kind === "gone" ? (
          <Card>
            <Text variant="body" testID="delete-member-gone">
              {review.message}
            </Text>
          </Card>
        ) : null}
        {review?.kind === "refused" ? (
          <Card>
            <Text variant="heading">This account can’t be deleted yet</Text>
            <Text variant="body" testID="delete-member-refused">
              {review.message}
            </Text>
          </Card>
        ) : null}
        {review?.kind === "review" ? (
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
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="delete-member-failure">
                {failure}
              </Text>
            ) : null}
            <Button
              kind="danger"
              label={busy ? review.copy.pendingLabel : noAccount ? "Delete member" : review.copy.confirmLabel}
              busy={busy}
              // Agreed to only over the lists as they are now.
              disabled={!confirmed || failedAs !== null || retrying}
              testID="delete-member-confirm"
              onPress={() =>
                confirm(review.copy.title, review.copy.description, noAccount ? "Delete member" : review.copy.confirmLabel)
              }
            />
          </>
        ) : null}
      </Screen>
    </>
  );
}

/**
 * The web's review before a church admin deletes someone: what goes and what stays, read from the
 * route that deletes, then one delete after a system alert. A failure stays on the page and says so.
 */
export function DeleteAccountReview({ memberId, noAccount }: { memberId: string; noAccount: boolean }) {
  return (
    <AdminOnly>
      <Review memberId={memberId} noAccount={noAccount} />
    </AdminOnly>
  );
}

const styles = StyleSheet.create({
  intro: { gap: space.sm },
  item: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  itemText: { flex: 1 },
  center: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
  centerText: { textAlign: "center" },
});
