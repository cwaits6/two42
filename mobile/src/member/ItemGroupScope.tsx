import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";

import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { GroupContext, useGroup } from "./GroupContext";
import { useMember } from "./MemberContext";

/**
 * Scopes a screen opened from All groups to the item's own group (the route's
 * `inGroupId`), so it reads and names that group while the tabs keep theirs.
 */
export function ItemGroupScope({ children }: { children: ReactNode }) {
  const colors = useColors();
  const { inGroupId } = useLocalSearchParams<{ inGroupId: string }>();
  const { viewer } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const group = groups.find((g) => g.groupId === inGroupId);

  if (!group) {
    return (
      <Card>
        <Text variant="title">This group isn’t one of yours</Text>
        <Text variant="body" color={colors.subtle}>
          You may have left it, or the link was for someone else.
        </Text>
        <Button label="Go to my groups" onPress={() => router.replace("/")} />
      </Card>
    );
  }
  return <GroupContext.Provider value={{ viewer, group }}>{children}</GroupContext.Provider>;
}
