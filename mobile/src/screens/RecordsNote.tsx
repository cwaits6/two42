import { StyleSheet, View } from "react-native";

import { recordsLabel } from "@/shared/recordsLabels";
import type { LabelField, ProfileRecords } from "@/shared/recordsTypes";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

/** Under a detail from the church's records: where it came from, and the way back to the church's value. */
export function RecordsNote<F extends LabelField>({
  records,
  field,
  onUseChurchValue,
  busy,
}: {
  records: ProfileRecords | null;
  field: F;
  onUseChurchValue: (field: F) => void;
  busy: boolean;
}) {
  const colors = useColors();
  const label = recordsLabel(records, field);
  if (!label) return null;
  if (label.kind !== "changed") {
    return (
      <Text variant="caption" color={colors.muted}>
        {label.kind === "locked" ? "Managed by your church" : "From your church's records"}
      </Text>
    );
  }
  return (
    <View style={styles.changed}>
      <Text variant="caption" color={colors.muted}>
        Changed in two42
      </Text>
      {label.churchValue ? (
        <Button kind="plain" label="Use your church's value" disabled={busy} onPress={() => void onUseChurchValue(field)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  changed: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm },
});
