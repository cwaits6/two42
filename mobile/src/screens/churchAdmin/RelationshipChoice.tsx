import type { FamilyMemberRelationship } from "@/data/types";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { LISTED_RELATIONSHIPS } from "./householdRules";

const PRIMARY = { value: "primary" as const, label: "Primary" };

/** How someone is related to a household, chosen in a native menu. `offerPrimary` says whether Primary is one of the choices. */
export function RelationshipChoice({
  value,
  offerPrimary = false,
  help,
  error,
  onChange,
  disabled,
}: {
  value: FamilyMemberRelationship | null;
  offerPrimary?: boolean;
  help?: string;
  error: string | null;
  onChange: (relationship: FamilyMemberRelationship) => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  const choices = offerPrimary ? [PRIMARY, ...LISTED_RELATIONSHIPS] : LISTED_RELATIONSHIPS;
  const chosen = choices.find((c) => c.value === value)?.label ?? "Choose a relationship";
  function open() {
    showActionSheet(
      { title: "Relationship", options: [...choices.map((c) => c.label), "Cancel"], cancelButtonIndex: choices.length },
      (index) => {
        if (index < choices.length) onChange(choices[index].value);
      },
    );
  }
  return (
    <>
      <RowGroup>
        <Row label="Relationship" detail={chosen} disabled={disabled} onPress={open} accessibilityHint={error ?? help} testID="relationship-choice" />
      </RowGroup>
      {help ? (
        <Text variant="callout" color={colors.muted}>
          {help}
        </Text>
      ) : null}
      {error ? (
        <Text variant="caption" color={colors.danger} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </>
  );
}
