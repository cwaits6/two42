import { Icon } from "@/ui/Icon";

import { useColors } from "@/theme/useColors";
import { Row, RowGroup } from "@/ui/Row";

/** One choice from a list too long for a segmented control, the chosen row checked. */
export function ChoiceRows({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: string; label: string }[];
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <RowGroup>
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <Row
            key={option.value}
            label={option.label}
            selected={chosen}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            trailing={chosen ? <Icon name="check" size={18} tintColor={colors.clayText} /> : <></>}
          />
        );
      })}
    </RowGroup>
  );
}
