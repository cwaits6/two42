import Picker, { type DateTimePickerProps } from "@expo/ui/community/datetime-picker";

/** `accessibilityLabel` names the control where its value alone is read out: the button Android draws. */
export type DatePickerProps = DateTimePickerProps & { accessibilityLabel?: string };

export default function DatePicker({ accessibilityLabel: _label, ...props }: DatePickerProps) {
  return <Picker {...props} />;
}
