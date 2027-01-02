import { Alert } from "react-native";

/** One sentence in the phone's own alert, for what a page has no place of its own to say. */
export function showMessage(message: string): void {
  Alert.alert(message);
}
