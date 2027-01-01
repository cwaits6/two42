
import type { HouseholdChoice as Household } from "@/data/churchAdminBackend";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

const NONE = "No household";

/** The household a person belongs to, chosen in a native menu; null households means the list couldn't be read. */
export function HouseholdChoice({
  households,
  value,
  onChange,
  disabled,
}: {
  households: Household[] | null;
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  const chosen = households?.find((h) => h.id === value)?.family_name ?? NONE;
  function open() {
    if (!households) return;
    showActionSheet(
      { title: "Household", options: [NONE, ...households.map((h) => h.family_name), "Cancel"], cancelButtonIndex: households.length + 1 },
      (index) => {
        if (index === 0) onChange(null);
        else if (index <= households.length) onChange(households[index - 1].id);
      },
    );
  }
  return (
    <>
      <RowGroup>
        <Row label="Household" detail={households ? chosen : null} disabled={!households || disabled} onPress={open} testID="household-choice" />
      </RowGroup>
      {households === null ? (
        <Text variant="callout" color={colors.muted}>
          Couldn’t load households. You can still send the invite and add a household later.
        </Text>
      ) : null}
    </>
  );
}
