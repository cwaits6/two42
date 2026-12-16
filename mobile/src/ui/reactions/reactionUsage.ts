import * as SecureStore from "expo-secure-store";

import { createReactionUsage } from "./reactionUsageStore";

export const reactionUsage = createReactionUsage({
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
});
