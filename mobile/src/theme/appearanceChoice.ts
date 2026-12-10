import * as SecureStore from "expo-secure-store";
import { Appearance } from "react-native";

import { createAppearanceStore } from "./appearance";

export const appearance = createAppearanceStore(
  {
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    removeItem: (key) => SecureStore.deleteItemAsync(key),
  },
  (style) => Appearance.setColorScheme(style),
);
