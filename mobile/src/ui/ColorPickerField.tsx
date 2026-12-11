import { ColorPicker, Host } from "@expo/ui/swift-ui";
import type { StyleProp, ViewStyle } from "react-native";

export type ColorPickerFieldProps = {
  selection: string;
  onSelectionChange: (value: string) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** The system's color well, labeled Color. */
export function ColorPickerField({ selection, onSelectionChange, disabled, style }: ColorPickerFieldProps) {
  return (
    <Host matchContents={{ vertical: true }} style={style} pointerEvents={disabled ? "none" : "auto"}>
      <ColorPicker label="Color" selection={selection} supportsOpacity={false} onSelectionChange={onSelectionChange} />
    </Host>
  );
}
