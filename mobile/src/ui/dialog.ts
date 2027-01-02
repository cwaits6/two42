import { Alert } from "react-native";

/** The arguments of `Alert.alert`, so a page can take one for the other. */
export type DialogArguments = Parameters<typeof Alert.alert>;

/** What shows a question or a message: `showDialog`, or `Alert.alert` on a page that still has Android's own alert. */
export type ShowDialog = (...args: DialogArguments) => void;

/** A question or a message over the page: the iPhone's own alert, and on Android a dialog in the app's colors. */
export function showDialog(...args: DialogArguments): void {
  Alert.alert(...args);
}
