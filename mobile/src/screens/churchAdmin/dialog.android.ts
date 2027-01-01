import { Alert } from "react-native";

/**
 * The iPhone's showDialog, which Back and a tap outside close as well. Android keeps an alert open
 * through both unless it is told otherwise. Neither presses a button, so nothing is confirmed.
 */
export function showDialog(...[title, message, buttons, options]: Parameters<typeof Alert.alert>): void {
  Alert.alert(title, message, buttons, { ...options, cancelable: true });
}
