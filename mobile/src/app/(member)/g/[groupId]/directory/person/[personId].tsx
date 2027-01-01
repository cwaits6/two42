import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { PersonMemberActions } from "@/screens/groupSettings/MemberMenu";
import { rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { useBlockPerson } from "@/screens/messages/useBlockPerson";
import { useMessagePerson } from "@/screens/messages/useMessagePerson";
import { PersonDetail } from "@/screens/PersonDetail";
import { PROFILE_WHERE, useOpenReport } from "@/screens/reportTarget";
import { displayName } from "@/shared/names";
import { householdOf, saveFromDirectory, useDirectory } from "@/screens/useDirectory";
import { useGroupDates } from "@/screens/useGroupDates";
import { useToolbarIcon } from "@/ui/Icon";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function PersonScreen() {
  const {
    personId,
    group: groupId,
    from,
    churchWide,
    scope,
  } = useLocalSearchParams<{ personId: string; group?: string; from?: string; churchWide?: string; scope?: string }>();
  const { viewer, group } = useGroup();
  const { groups } = useMember();
  // `group` also turns on member actions; `from` only names the group in a saved contact.
  const contactGroupId = from ?? groupId ?? (churchWide ? null : group.groupId);
  const router = useRouter();
  const messagePerson = useMessagePerson();
  const blockPerson = useBlockPerson();
  const openReport = useOpenReport();
  const toolbarIcon = useToolbarIcon();
  const { state, controls, relativesOf, relativesFailed, reload, refresh, refreshing } = useDirectory("/g/[groupId]/directory/person/[id]");
  const directory = state.status === "ready" ? state.data : null;
  const person = directory?.people.find((p) => p.id === personId);
  // `scope` is the one group the directory showed when this person was opened; without it no dates show.
  const groupDates = useGroupDates(scope ?? null);
  const refreshAll = () => {
    refresh();
    groupDates.refresh();
  };
  // A save from this person's Edit member changes the details shown here.
  const latestRefresh = useRef(refreshAll);
  useEffect(() => {
    latestRefresh.current = refreshAll;
  });
  useEffect(() => rosterChanges.subscribe(() => latestRefresh.current()), []);
  /** Opened on the same terms as this entry: the same group's dates, member actions and saved contact. */
  const openRelative = (relativeId: string) => {
    if (!directory?.people.some((p) => p.id === relativeId)) return undefined;
    const kept = new URLSearchParams(
      Object.entries({ group: groupId, from, churchWide, scope }).flatMap(([key, value]) => (value ? [[key, value]] : [])),
    ).toString();
    return () => router.push(`/g/${group.groupId}/directory/person/${relativeId}${kept ? `?${kept}` : ""}` as Href);
  };
  const block = person ? blockPerson(person) : undefined;
  // As on the web: anyone else listed can be reported; Block needs an account, so blockPerson() leaves it out otherwise.
  const reportable = !!person && person.id !== viewer.userId;
  return (
    <>
      <Stack.Screen options={{ title: "" }} />
      {person && reportable ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="More">
            <Stack.Toolbar.MenuAction
              icon={toolbarIcon("flag")}
              onPress={() => openReport({ kind: "profile", id: person.id, writer: displayName(person), text: "", where: PROFILE_WHERE })}
            >
              Report profile
            </Stack.Toolbar.MenuAction>
            {/* Unblock is on the page itself and in Settings, never here. */}
            {block && !block.blocked ? (
              <Stack.Toolbar.MenuAction icon={toolbarIcon("handRaised")} destructive onPress={block.block}>
                {`Block ${block.firstName}`}
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      <Screen onRefresh={refreshAll} refreshing={refreshing} hasFields={false}>
        {state.status === "loading" ? <Loading rows={2} label="Loading their details" /> : null}
        {state.status === "failed" ? <Failed what="their details" reference={state.reference} onRetry={reload} /> : null}
        {directory && !person ? <Empty message="This person isn’t in the group’s directory." /> : null}
        {directory && person ? <PersonMemberActions person={person} groupId={groupId} orgName={directory.orgName} /> : null}
        {directory && person ? (
          <PersonDetail
            person={person}
            household={householdOf(directory, person)}
            viewerId={viewer.userId}
            controls={controls}
            dates={groupDates.dates[person.id]}
            onEdit={() => router.push("/profile/my-profile", { withAnchor: true })}
            onSaveContact={saveFromDirectory(directory, {
              group: groups.find((g) => g.groupId === contactGroupId) ?? null,
              timeZone: viewer.timeZone,
            })}
            onMessage={messagePerson(person.id)}
            relatives={relativesOf(person.id)}
            relativesFailed={relativesFailed}
            onOpenRelative={openRelative}
            blocked={block?.blocked ? { firstName: block.firstName, onUnblock: block.unblock } : undefined}
          />
        ) : null}
      </Screen>
    </>
  );
}
