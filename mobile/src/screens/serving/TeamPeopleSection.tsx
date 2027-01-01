import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { EMPTY_ROSTER, sortRoster } from "./servingList";
import { TeamPeople } from "./TeamPeople";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";

/**
 * Team members on a team's page for someone who can't change the roster. The
 * roster comes from the Serving page's own read, the one a member may make.
 */
export function TeamPeopleSection({ teamId, reread = 0 }: { teamId: string; reread?: number }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const { state, reload, refresh } = useLoad(() => backend.servingTeams(viewer, group), [group.groupId], ROUTE);
  const pulled = useRef(reread);
  useEffect(() => {
    if (pulled.current === reread) return;
    pulled.current = reread;
    refresh();
  });
  const members = state.status === "ready" ? sortRoster(state.data.rosters[teamId] ?? []) : null;
  return (
    <View style={styles.section}>
      <Text variant="heading">Team members</Text>
      {state.status === "loading" ? <Loading rows={2} label="Loading members" /> : null}
      {state.status === "failed" ? <Failed what="the team roster" reference={state.reference} onRetry={reload} /> : null}
      {members && members.length === 0 ? (
        <Text variant="callout" color={colors.muted}>
          {EMPTY_ROSTER}
        </Text>
      ) : null}
      {members && members.length > 0 ? (
        <Card>
          <TeamPeople members={members} />
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
});
