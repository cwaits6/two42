import type { FamilyMemberRelationship } from "@/data/types";
import { colors } from "@/theme/tokens";
import { showActionSheet } from "@/ui/actionSheet";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { LISTED_RELATIONSHIPS } from "./householdRules";

const PRIMARY = { value: "primary" as const, label: "Primary" };

/** How a member without an account is related to their household. Primary is offered only where it is already saved. */
export function RelationshipChoice({
  value,
  offerPrimary,
  error,
  onChange,
  disabled,
}: {
  value: FamilyMemberRelationship | null;
  offerPrimary: boolean;
  error: string | null;
  onChange: (relationship: FamilyMemberRelationship) => void;
  disabled?: boolean;
}) {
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
        <Row label="Relationship" detail={chosen} disabled={disabled} onPress={open} accessibilityHint={error ?? undefined} testID="relationship-choice" />
      </RowGroup>
      {error ? (
        <Text variant="caption" color={colors.danger} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </>
  );
}
