import { Platform } from "react-native";

import { BarTitle } from "./BarTitle";

/** The `Stack.Screen` options that title a page. Android's own title is one line that grows with the phone's text and is cut off. */
export function pageTitle(title: string): { title: string; headerTitle?: typeof BarTitle } {
  return Platform.OS === "android" ? { title, headerTitle: BarTitle } : { title };
}
