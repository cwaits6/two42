import { useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { backend, session } from "@/services";
import { servingTokenTeam } from "@/shared/links";
import { openWeb } from "@/shared/openWeb";
import { useStore } from "@/shared/store";
import { colors } from "@/theme/tokens";
import { Text } from "@/ui/Text";

/**
 * A serving email's link. A signed-in member who may read the team gets its
 * page; anyone else keeps the web page, where a signed link acts without
 * signing in.
 */
export function ServingLink({ group, team, token }: { group: string | null; team: string | null; token: string | null }) {
  const router = useRouter();
  const status = useStore(session).status;
  const handled = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
      if (groupId) router.replace(`/g/${groupId}/group/serving/${teamId}` as Href);
      else toWeb();
    });
  }, [status, group, team, token, router]);

  return (
    <Text variant="body" color={colors.muted}>
      Opening your link…
    </Text>
  );
}
