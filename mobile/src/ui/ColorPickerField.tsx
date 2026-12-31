import { ColorPicker, Host } from "@expo/ui/swift-ui";
import type { StyleProp, ViewStyle } from "react-native";

export type ColorPickerFieldProps = {
  selection: string;
  onSelectionChange: (value: string) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** For Android, which offers a few colors: the color last saved, offered too when it is not one of them. Left out, it is the one the field opened with. */
  saved?: string | null;
  /** For Android: there is no color yet, so `selection` is only where the iPhone's color well starts. */
  unset?: boolean;
};

/** The system's color well, labeled Color. */
export function ColorPickerField({ selection, onSelectionChange, disabled, style }: ColorPickerFieldProps) {
  return (
    <Host matchContents={{ vertical: true }} style={style} pointerEvents={disabled ? "none" : "auto"}>
      <ColorPicker label="Color" selection={selection} supportsOpacity={false} onSelectionChange={onSelectionChange} />
    </Host>
  );
}
