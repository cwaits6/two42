import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { SuggestedChild } from "@/data/profileRecords";
import { logError } from "@/log";
import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { childDetails } from "@/shared/suggestedChildren";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { churchToday } from "./celebrationEntries";

/**
 * Children the church's records list in the family, for the household's
 * primary and spouse to add or dismiss. Nothing shows when there are none, or
 * when they can't be read: row-level security shows none to anyone else.
 */
export function SuggestedChildrenCard({ householdId, onAdded }: { householdId: string; onAdded: () => void }) {
  const viewer = useViewer();
  const { state, reread } = useKeptLoad<SuggestedChild[]>(
    "suggestedChildren",
    () => backend.suggestedChildren(viewer, householdId),
    [viewer.userId, householdId],
    "/household",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const children = state.status === "ready" ? state.data : [];
  if (children.length === 0 && !message) return null;
  const today = churchToday(viewer.timeZone);

  async function decide(child: SuggestedChild, write: (child: SuggestedChild) => Promise<WriteResult>, done: string, added: boolean) {
    setBusy(child.id);
    setMessage(null);
    let result: WriteResult;
    try {
      result = await write(child);
    } catch (error) {
      logError("Suggested child decision failed", error, { route: "/household", step: "suggested_child" });
      result = { ok: false, message: "Couldn't save that. Try again.", changed: true };
    } finally {
      setBusy(null);
    }
    setMessage(result.ok ? { text: done, failed: false } : { text: result.message, failed: true });
    if (result.ok || result.changed) reread();
    // An add whose answer was lost may still have landed, so the household is read again either way.
    if (added && (result.ok || result.changed)) onAdded();
  }

  const name = (child: SuggestedChild) => `${child.first_name} ${child.last_name}`;
  const dismiss = (child: SuggestedChild) =>
    Alert.alert(`Dismiss ${child.first_name}?`, "two42 won't suggest them again. You can still add them yourself.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Dismiss",
        style: "destructive",
        onPress: () => void decide(child, (c) => backend.dismissSuggestedChild(c), `Dismissed. ${name(child)} won't be suggested again.`, false),
      },
    ]);

  return (
    <Card style={styles.card} testID="suggested-children">
      {children.length > 0 ? (
        <>
          <Text variant="heading">Suggested from your church&apos;s records</Text>
          <Text variant="callout" color={colors.muted}>
            Your church lists these children in your family. Add them to your household, or dismiss them.
          </Text>
        </>
      ) : null}
      {children.map((child) => {
        const details = childDetails(child, today).join(" · ");
        return (
          <AdaptiveRow key={child.id} style={styles.child}>
            <View style={styles.text}>
              <Text variant="bodyStrong">{name(child)}</Text>
              {details ? (
                <Text variant="caption" color={colors.muted}>
                  {details}
                </Text>
              ) : null}
            </View>
            <View style={styles.actions}>
              <Button
                kind="secondary"
                label="Add to household"
                accessibilityLabel={`Add ${name(child)} to household`}
                busy={busy === child.id}
                disabled={!!busy}
                onPress={() => void decide(child, (c) => backend.addSuggestedChild(c), `Added ${name(child)} to your household.`, true)}
              />
              <Button
                kind="plain"
                label="Dismiss"
                accessibilityLabel={`Dismiss ${name(child)}`}
                disabled={!!busy}
                onPress={() => dismiss(child)}
              />
            </View>
          </AdaptiveRow>
        );
      })}
      {message ? (
        <Text variant="callout" color={message.failed ? colors.danger : colors.success} accessibilityRole="alert">
          {message.text}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  child: { gap: space.sm },
  text: { ...adaptiveText, gap: 2 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
});
