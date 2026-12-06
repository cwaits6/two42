import { useLocalSearchParams } from "expo-router";

import { ServingLink } from "@/screens/links/ServingLink";
import { Screen } from "@/ui/Screen";

/** Where a serving email's link lands; it opens the team page or the web page at once. */
export default function ServingLinkScreen() {
  const { group, team, token } = useLocalSearchParams<{ group?: string; team?: string; token?: string }>();
  return (
    <Screen>
      {/* A second link reuses this screen; a fresh component drops the first link's pending lookup. */}
      <ServingLink
        key={`${group ?? ""}|${team ?? ""}|${token ?? ""}`}
        group={group ?? null} team={team ?? null} token={token ?? null} />
    </Screen>
  );
}
