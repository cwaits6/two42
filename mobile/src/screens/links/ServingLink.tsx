import { useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { backend, session } from "@/services";
import { servingTokenTeam } from "@/shared/links";
import { openWeb } from "@/shared/openWeb";
import { pendingLinks } from "@/shared/pendingLinks";
import { useStore } from "@/shared/store";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

import { useMounted } from "./LinkParts";

/**
 * A serving email's link. A signed-in member who may read the team gets its
 * page; anyone else keeps the web page, where a signed link acts without
 * signing in.
 */
export function ServingLink({ group, team, token }: { group: string | null; team: string | null; token: string | null }) {
  const colors = useColors();
  const router = useRouter();
  const status = useStore(session).status;
  const handled = useRef(false);
  const mounted = useMounted();

  useEffect(() => {
    if (status === "loading" || handled.current) return;
    handled.current = true;
    const teamId = team ?? (token ? servingTokenTeam(token) : null);
    const webPath = token ? `/serving/go?token=${encodeURIComponent(token)}` : `/g/${group}/serving/${team}`;
    const toWeb = () => {
      router.replace("/");
      void openWeb(webPath);
    };
    if (status !== "signedIn" || !teamId) {
      toWeb();
      return;
    }
    void (group ? Promise.resolve(group) : backend.teamGroup(teamId)).then((groupId) => {
      // Someone who left while the lookup ran is not pulled back to it.
      if (!mounted.current) return;
      if (session.get().status !== "signedIn") {
        toWeb();
        return;
      }
      if (!groupId) {
        toWeb();
        return;
      }
      const page = `/g/${groupId}/group/serving/${teamId}`;
      // In first-time setup the team page can't open yet; it opens once setup is finished.
      if (pendingLinks.memberReady()) router.replace(page as Href);
      else {
        pendingLinks.holdMember(page);
        router.replace("/");
      }
    });
  }, [status, group, team, token, router, mounted]);

  return (
    <Text variant="body" color={colors.muted}>
      Opening your link…
    </Text>
  );
}
