import { useLocalSearchParams } from "expo-router";

import { ServingLink } from "@/screens/links/ServingLink";
import { Screen } from "@/ui/Screen";

/** Where a serving email's link lands; it opens the team page or the web page at once. */
export default function ServingLinkScreen() {
  const params = useLocalSearchParams<{ group?: string | string[]; team?: string | string[]; token?: string | string[] }>();
  // A repeated parameter arrives as a list; the web reads its first value, and so does the app.
  const [group, team, token] = [params.group, params.team, params.token].map((value) =>
    Array.isArray(value) ? value[0] : value,
  );
  return (
    <Screen>
      {/* A second link reuses this screen; a fresh component drops the first link's pending lookup. */}
      <ServingLink
        key={`${group ?? ""}|${team ?? ""}|${token ?? ""}`}
        group={group ?? null} team={team ?? null} token={token ?? null} />
    </Screen>
  );
}
