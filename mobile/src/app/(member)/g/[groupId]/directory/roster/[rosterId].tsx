import { Stack, useLocalSearchParams, useRouter } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { GroupRoster, rosterPeople } from "@/screens/GroupsView";
import { useDirectory } from "@/screens/useDirectory";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { pageTitle } from "@/ui/pageTitle";

export default function RosterScreen() {
  const { rosterId } = useLocalSearchParams<{ rosterId: string }>();
  const { group } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const { state, reload } = useDirectory("/g/[groupId]/directory/roster/[id]");
  const roster = groups.find((g) => g.groupId === rosterId);
  return (
    <>
      <Stack.Screen options={pageTitle(roster?.name ?? "Group")} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading the group" /> : null}
        {state.status === "failed" ? <Failed what="the group" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !roster ? <Empty message="This group isn’t one of yours." /> : null}
        {state.status === "ready" && roster ? (
          <GroupRoster
            name={roster.name}
            people={rosterPeople(state.data, roster.groupId)}
            onOpenPerson={(person) => router.push(`/g/${group.groupId}/directory/person/${person.id}?from=${roster.groupId}`)}
          />
        ) : null}
      </Screen>
    </>
  );
}
