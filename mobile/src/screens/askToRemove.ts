import { Alert } from "react-native";

/** Asks before something is deleted or removed, in the phone's own alert; `onConfirm` runs on the red button. */
export function askToRemove(title: string, message: string | undefined, confirm: string, onConfirm: () => void): void {
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirm, style: "destructive", onPress: onConfirm },
  ]);
}
