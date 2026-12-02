import * as SecureStore from "expo-secure-store";

import { createCalendarViewChoice } from "./viewChoice";

export const calendarViewChoice = createCalendarViewChoice({
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
});
