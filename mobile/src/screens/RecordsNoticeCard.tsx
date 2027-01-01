import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { changeableFilled } from "@/shared/recordsLabels";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

/**
 * Shown once, after the church's records first fill in some of the member's
 * details: which ones they may change, and Got it. It reads beside the profile
 * and shows nothing when it can't be read.
 */
export function RecordsNoticeCard({
  household,
  onOpen,
  refreshes,
}: {
  household: { id: string; canEdit: boolean } | null;
  onOpen: (screen: "profile-edit" | "household-edit") => void;
  /** Counts the profile's refreshes; each one reads the notice again, since one can come due while this stays mounted. */
  refreshes: number;
}) {
  const colors = useColors();
  const viewer = useViewer();
  const { state, updateData, refresh } = useLoad(
    async () => {
      const records = await backend.ownProfileRecords(viewer);
      if (!records.noticeDue) return null;
      const ofHousehold = household?.canEdit ? await backend.ownHouseholdRecords(viewer, household.id) : null;
      return { records, household: ofHousehold };
    },
    [viewer.userId, household?.id, household?.canEdit],
    "/profile",
  );
  const readFor = useRef(refreshes);
  useEffect(() => {
    if (readFor.current === refreshes) return;
    readFor.current = refreshes;
    refresh();
  }, [refreshes, refresh]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const due = state.status === "ready" ? state.data : null;
  if (!due) return null;
  const changeable = changeableFilled(due.records, { records: due.household, canEdit: !!household?.canEdit });

  async function dismiss() {
    setBusy(true);
    setFailure(null);
    const result = await backend.dismissRecordsNotice(viewer);
    setBusy(false);
    if (result.ok) updateData(() => null);
    else setFailure(result.message);
  }

  return (
    <Card style={styles.card} testID="records-notice">
      <Text variant="bodyStrong">Your church filled in some of your details from its records.</Text>
      {changeable.length > 0 ? (
        <>
          <Text variant="callout" color={colors.muted}>
            You can change or clear any of these:
          </Text>
          <RowGroup>
            {changeable.map((detail) => (
              <Row
                key={detail.field}
                label={detail.label}
                accessibilityHint="Opens the form to change it"
                // A household detail's link names the Household tab; every other detail is on the profile form.
                onPress={() => onOpen(detail.href.startsWith("?") ? "household-edit" : "profile-edit")}
              />
            ))}
          </RowGroup>
        </>
      ) : null}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <Button kind="secondary" label="Got it" busy={busy} onPress={dismiss} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
});
