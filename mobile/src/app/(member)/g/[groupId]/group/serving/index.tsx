import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { managesTeams } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { servingList } from "@/screens/serving/servingList";
import { TeamList } from "@/screens/serving/TeamList";
import { TeamSchedule } from "@/screens/serving/TeamSchedule";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

export default function Serving() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesTeams(group);
  const { state, reload, refresh, refreshing } = useLoad(
    () => backend.servingTeams(viewer, group),
    [group.groupId],
    "/g/[groupId]/group/serving",
  );
  // Pulling the page also rereads the team open beside the list.
  const [pulls, setPulls] = useState(0);
  const pull = () => {
    refresh();
    setPulls((n) => n + 1);
  };
  const selection = useSelection<string>((teamId) => `/g/${group.groupId}/group/serving/${teamId}` as Href);

  // A date taken or cancelled on a team's own screen changes that team's line here.
  // Each render's `refresh` asks for the read after the one it saw, so a return calls the latest.
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );

  const list = state.status === "ready" ? servingList(state.data, manages) : null;
  const none = list !== null && list.signUp.length === 0 && list.roster.length === 0;

  return (
    <>
      <Stack.Screen options={{ title: "Serving" }} />
      <Screen onRefresh={pull} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          Sign up to serve, and see who is on each team.
        </Text>
        {state.status === "loading" ? <Loading label="Loading the teams" /> : null}
        {state.status === "failed" ? <Failed what="serving teams" reference={state.reference} onRetry={reload} /> : null}
        {none ? (
          <>
            <Empty
              message="No teams are serving yet."
              action={
                manages ? { label: "Go to Teams", onPress: () => router.push(`/g/${group.groupId}/group/settings/teams` as Href) } : undefined
              }
            />
            {manages ? (
              <Text variant="callout" color={colors.muted}>
                On Teams, edit a team and turn on Serving role, then let people sign up in its Team settings.
              </Text>
            ) : null}
          </>
        ) : null}
        {list && !none ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a team to see its dates."
            list={<TeamList list={list} selected={selection.selected} onOpen={selection.open} />}
            detail={
              selection.selected ? (
                <DetailPane>
                  <TeamSchedule key={selection.selected} teamId={selection.selected} onChanged={refresh} reread={pulls} />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
