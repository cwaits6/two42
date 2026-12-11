import { Alert, type AlertButton } from "react-native";

import type { ActionSheetOptions } from "./actionSheet";

// An Android alert holds three buttons at most.
const BUTTONS = 3;
const MORE = "More";

export type SheetPage = { choices: number[]; more: boolean; cancel: boolean };

/** Splits a sheet's choices over alerts: each but the last ends in More, the last in Cancel when the sheet has one. */
export function sheetPages(count: number, cancelIndex: number | undefined): SheetPage[] {
  const hasCancel = cancelIndex !== undefined && cancelIndex >= 0 && cancelIndex < count;
  const rest = Array.from({ length: count }, (_, index) => index).filter((index) => !hasCancel || index !== cancelIndex);
  const lastHolds = hasCancel ? BUTTONS - 1 : BUTTONS;
  const pages: SheetPage[] = [];
  while (rest.length > lastHolds) pages.push({ choices: rest.splice(0, BUTTONS - 1), more: true, cancel: false });
  pages.push({ choices: rest, more: false, cancel: hasCancel });
  return pages;
}

/** The same choices as the iPhone sheet, shown in system alerts until Android gets its own menus. */
export function showActionSheet(options: ActionSheetOptions, onChoose: (index: number) => void): void {
  const { cancelButtonIndex } = options;
  const pages = sheetPages(options.options.length, cancelButtonIndex);
  const cancel = () => {
    if (cancelButtonIndex !== undefined) onChoose(cancelButtonIndex);
  };
  const show = (at: number) => {
    const page = pages[at];
    const buttons: AlertButton[] = page.choices.map((index) => ({
      text: options.options[index],
      onPress: () => onChoose(index),
    }));
    if (page.more) buttons.push({ text: MORE, onPress: () => show(at + 1) });
    if (page.cancel && cancelButtonIndex !== undefined) {
      buttons.unshift({ text: options.options[cancelButtonIndex], style: "cancel", onPress: cancel });
    }
    Alert.alert(options.title ?? "", options.message, buttons, { cancelable: true, onDismiss: cancel });
  };
  show(0);
}
