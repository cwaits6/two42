import { Platform } from "react-native";

import { buildEmojiCategories, newestEmojiVersion, type EmojiCategory, type EmojiEntry, type EmojiGroupMessage } from "./emojiList";

let loaded: EmojiCategory[] | null = null;

/**
 * The emoji list bundled with the app, so the picker works offline. Required on
 * the first open rather than at launch: the data is large and most visits never open it.
 */
export async function loadEmoji(): Promise<EmojiCategory[]> {
  if (!loaded) {
    const data: readonly EmojiEntry[] = require("emojibase-data/en/data.json");
    const messages: { groups: EmojiGroupMessage[] } = require("emojibase-data/en/messages.json");
    loaded = buildEmojiCategories(data, messages.groups, newestEmojiVersion(Platform.OS, Platform.Version));
  }
  return loaded;
}
