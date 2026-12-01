import { Stack, type Href } from "expo-router";
import { useState } from "react";

import { GroupChip } from "@/screens/GroupChip";
import { useGroup } from "@/member/GroupContext";
import { HouseholdDetail, PersonDetail } from "@/screens/PersonDetail";
import { householdOf, useDirectory } from "@/screens/useDirectory";
import { displayName, initials } from "@/shared/names";
import { Avatar } from "@/ui/Avatar";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";

type View = "members" | "households";

const VIEWS: { value: View; label: string }[] = [
  { value: "members", label: "Members" },
  { value: "households", label: "Households" },
];

export default function Directory() {
  const { group } = useGroup();
  const [view, setView] = useState<View>("members");
  const { state, refresh, refreshing, reload } = useDirectory("/g/[groupId]/directory");
  const selection = useSelection<string>((key) => {
    const [kind, id] = key.split(":");
    return `/g/${group.groupId}/directory/${kind}/${id}` as Href;
  });
  const directory = state.status === "ready" ? state.data : null;
  const [openKind, openId] = selection.selected?.split(":") ?? [];
  const openPerson = openKind === "person" ? directory?.people.find((p) => p.id === openId) : undefined;
  const openHousehold = openKind === "household" ? directory?.households.find((h) => h.id === openId) : undefined;

  const list =
    view === "members" ? (
      <RowGroup>
        {(directory?.people ?? []).map((person) => {
          const household = directory ? householdOf(directory, person) : null;
          return (
            <Row
              key={person.id}
              label={displayName(person)}
              detail={household?.family_name ? `${household.family_name} household` : null}
              leading={<Avatar initials={initials(person)} size={40} />}
              selected={selection.selected === `person:${person.id}`}
              onPress={() => selection.open(`person:${person.id}`)}
            />
          );
        })}
      </RowGroup>
    ) : (
      <RowGroup>
        {(directory?.households ?? []).map((household) => (
          <Row
            key={household.id}
            label={household.family_name ?? "Household"}
            detail={household.people.map((p) => p.preferred_name || p.first_name).filter(Boolean).join(", ")}
            leading={<Avatar initials={(household.family_name ?? "?").slice(0, 1)} size={40} />}
            selected={selection.selected === `household:${household.id}`}
            onPress={() => selection.open(`household:${household.id}`)}
          />
        ))}
      </RowGroup>
    );

  const empty =
    directory && (view === "members" ? directory.people.length === 0 : directory.households.length === 0);

  return (
    <>
      <Stack.Screen options={{ title: "Directory", headerTitle: () => <GroupChip /> }} />
      <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
        <Segmented
          options={VIEWS}
          value={view}
          onChange={(next) => {
            setView(next);
            selection.clear();
          }}
        />
        {state.status === "loading" ? <Loading label="Loading the directory" /> : null}
        {state.status === "failed" ? <Failed what="the directory" reference={state.reference} onRetry={reload} /> : null}
        {empty ? <Empty message={view === "members" ? "No one is listed in this group." : "No households are listed in this group."} /> : null}
        {directory && !empty ? (
          <ListDetail
            wide={selection.wide}
            placeholder={view === "members" ? "Choose someone to see their details." : "Choose a household to see it here."}
            list={list}
            detail={
              openPerson && directory ? (
                <DetailPane>
                  <PersonDetail person={openPerson} household={householdOf(directory, openPerson)} />
                </DetailPane>
              ) : openHousehold ? (
                <DetailPane>
                  <HouseholdDetail household={openHousehold} />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
