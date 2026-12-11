import { ActionSheetIOS, type ActionSheetIOSOptions } from "react-native";

export type ActionSheetOptions = Pick<
  ActionSheetIOSOptions,
  "title" | "message" | "options" | "cancelButtonIndex" | "destructiveButtonIndex"
>;

/** A list of choices from the bottom of the screen; `onChoose` gets the index of the one tapped. */
export function showActionSheet(options: ActionSheetOptions, onChoose: (index: number) => void): void {
  ActionSheetIOS.showActionSheetWithOptions(options, onChoose);
}
