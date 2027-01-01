import { Icon } from "@/ui/Icon";

import { useColors } from "@/theme/useColors";
import { Row, RowGroup } from "@/ui/Row";

/** A short choice as rows that check, one chosen at a time. */
export function ChoiceRows<T extends string>({
  title,
  options,
  value,
  onChange,
  disabled,
  testID,
}: {
  title: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <RowGroup title={title}>
      {options.map((option) => (
        <Row
          key={option.value}
          label={option.label}
          selected={option.value === value}
          disabled={disabled}
          onPress={() => onChange(option.value)}
          trailing={option.value === value ? <Icon name="check" size={18} tintColor={colors.clayText} /> : <></>}
          testID={testID ? `${testID}-${option.value}` : undefined}
        />
      ))}
    </RowGroup>
  );
}
