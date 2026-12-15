import Picker, { type DateTimePickerProps } from "@expo/ui/community/datetime-picker";

/**
 * `accessibilityLabel` names the control where its value alone is read out: the button Android draws.
 * No `onChange`: the Android control reports a choice through `onValueChange` alone.
 */
export type DatePickerProps = Omit<DateTimePickerProps, "onChange"> & { accessibilityLabel?: string };

export default function DatePicker({ accessibilityLabel: _label, ...props }: DatePickerProps) {
  return <Picker {...props} />;
}
