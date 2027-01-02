import { router, type Href } from "expo-router";
import { Alert, Linking } from "react-native";

import { API_URL } from "@/config";
import { logWarn } from "@/log";
import { curly } from "@/screens/calendar/curly";
import { isSafeLink } from "@/shared/announcementFormat";
import { linkTarget } from "@/shared/links";
import { openAddress, openWeb } from "@/shared/openWeb";
import { notOpened } from "@/shared/teamPage";

/** Opens a link in an announcement; `words` are the text it is on. An unsafe address opens nothing. */
export async function openLink(href: string, words: string): Promise<void> {
  if (!isSafeLink(href)) return;
  // An iPhone opens no address whose start is in capitals.
  const address = href.replace(/^[a-z]+/i, (scheme) => scheme.toLowerCase());
  if (address.startsWith("http")) {
    const target = linkTarget(address, API_URL, []);
    if (target.kind === "app") return router.push(target.path as Href);
    if (target.kind === "web") return openWeb(target.path);
    if (await openAddress(address)) return;
  } else {
    try {
      await Linking.openURL(address);
      return;
    } catch (error) {
      logWarn("Address could not be opened", error, { route: "/g/[groupId]/announcements/[id]" });
    }
  }
  Alert.alert(curly(notOpened(words.trim() || "the link")));
}
