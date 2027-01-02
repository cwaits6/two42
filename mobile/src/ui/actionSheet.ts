import { ActionSheetIOS, type ActionSheetIOSOptions } from "react-native";

export type ActionSheetOptions = Pick<
  ActionSheetIOSOptions,
  "title" | "message" | "options" | "cancelButtonIndex" | "destructiveButtonIndex"
> & {
  /** The choice in force now, for a list that sets a value. Android marks it; the iPhone's sheet has no mark for one. */
  selectedIndex?: number;
};

/** A list of choices from the bottom of the screen; `onChoose` gets the index of the one tapped. */
export function showActionSheet({ selectedIndex: _marked, ...options }: ActionSheetOptions, onChoose: (index: number) => void): void {
  ActionSheetIOS.showActionSheetWithOptions(options, onChoose);
}
