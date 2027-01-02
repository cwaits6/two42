import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { churchToday } from "@/screens/celebrationEntries";
import { rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { HouseholdDetail } from "@/screens/PersonDetail";
import { useDirectory } from "@/screens/useDirectory";
import { untilRead } from "@/shared/untilRead";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function HouseholdScreen() {
  const { householdId, from, churchWide, scope: scopeGroupId } = useLocalSearchParams<{
    householdId: string;
    from?: string;
    churchWide?: string;
    scope?: string;
  }>();
  // `scope` carries the one group the directory showed, so a person opened from here shows their dates in it.
  const scope = from ? `?from=${from}${scopeGroupId ? `&scope=${scopeGroupId}` : ""}` : churchWide ? "?churchWide=1" : "";
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { controls, reload, refresh, reread, refreshing, ...read } = useDirectory("/g/[groupId]/directory/household/[id]");
  const state = untilRead(read, ({ households }) => !households.some((h) => h.id === householdId));
  // This page stays under the profile menu, where a church admin can change the household's photo.
  const latestReread = useRef(reread);
  useEffect(() => {
    latestReread.current = reread;
  });
  useEffect(() => rosterChanges.subscribe(() => latestReread.current()), []);
  const directory = state.status === "ready" ? state.data : null;
  const household = directory?.households.find((h) => h.id === householdId);
  return (
    <>
      <Stack.Screen options={{ title: "Household" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={2} label="Loading the household" /> : null}
        {state.status === "failed" ? <Failed what="the household" reference={state.reference} onRetry={reload} /> : null}
        {directory && !household ? <Empty message="This household isn’t in the group’s directory." /> : null}
        {directory && household ? (
          <HouseholdDetail
            household={household}
            people={directory.people}
            viewerFamilyId={directory.viewerFamilyId}
            today={churchToday(viewer.timeZone)}
            controls={controls}
            onOpenPerson={(person) => router.push(`/g/${group.groupId}/directory/person/${person.id}${scope}` as Href)}
            onEdit={() => router.push("/profile/household", { withAnchor: true })}
          />
        ) : null}
      </Screen>
    </>
  );
}
