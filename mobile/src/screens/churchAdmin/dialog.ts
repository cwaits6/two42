import { Alert } from "react-native";

/** A church admin page's question or message, in the phone's own alert. */
export function showDialog(...dialog: Parameters<typeof Alert.alert>): void {
  Alert.alert(...dialog);
}
