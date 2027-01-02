import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { managesTeams } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { untilRead } from "@/shared/untilRead";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

import { teamsPageAccess } from "./teamManage";
import { TeamRosterSection } from "./TeamRosterSection";

const ROUTE = "/g/[groupId]/group/serving/team-members";

/** A team's members as the Teams page opens them, with the team lead switch for whoever may change it. */
export function TeamMembers() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { viewer, group } = useGroup();
  const { reload, refresh, refreshing, ...load } = useKeptLoad("servingTeamsAdmin", () => backend.servingTeamsAdmin(viewer, group), [group.groupId], ROUTE);
  const state = untilRead(load, ({ teams }) => !teams.some((t) => t.id === teamId));
  const [pulls, setPulls] = useState(0);
  const read = state.status === "ready" ? state.data : null;
  const team = read?.teams.find((t) => t.id === teamId);
  return (
    <>
      <Stack.Screen options={{ title: team?.name ?? "Team members" }} />
      <Screen
        onRefresh={() => {
          refresh();
          setPulls((n) => n + 1);
        }}
        refreshing={refreshing}
      >
        {state.status === "loading" ? <Loading rows={2} label="Loading members" /> : null}
        {state.status === "failed" ? <Failed what="the team" reference={state.reference} onRetry={reload} /> : null}
        {read && !team ? <Empty message="This team was deleted." /> : null}
        {read && team ? (
          <TeamRosterSection
            teamId={team.id}
            teamName={team.name}
            access={teamsPageAccess(
              { isLeader: group.isLeader, managesTeams: managesTeams(group), ledTeamIds: read.ledTeamIds, prayerTeamId: read.prayerTeamId, permissionTeamIds: read.permissionTeamIds },
              team.id,
            )}
            leadToggles
            isPrayerTeam={read.prayerTeamId === undefined ? undefined : read.prayerTeamId === team.id}
            carriesPermissions={read.permissionTeamIds?.includes(team.id)}
            pulls={pulls}
          />
        ) : null}
      </Screen>
    </>
  );
}
