import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";

import type { AboutPerson } from "@/data/about";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Empty, Failed, Loading } from "@/ui/States";

import { useAboutDraft } from "./AboutDraft";
import { visibleCandidates } from "./aboutLists";

/** Picks one of the group's members for the Leadership list, then opens their title and bio. */
export function AddLeader() {
  const { viewer, group } = useGroup();
  const draft = useAboutDraft();
  const searchColors = useSearchColors();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const { state, reload } = useLoad(
    () => backend.aboutCandidates(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/about/edit",
  );
  const shown =
    state.status === "ready"
      ? visibleCandidates(
          state.data,
          draft.leaders.map((l) => l.profile_id),
          query,
        )
      : [];

  function add(person: AboutPerson) {
    draft.addLeader(person);
    // Straight to the title, so the new entry doesn't sit empty.
    router.replace({ pathname: `/g/${group.groupId}/group/about-edit/leader`, params: { id: person.id } } as Href);
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: "Add member",
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Search members",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          },
        }}
      />
      <Screen>
        {state.status === "loading" ? <Loading label="Loading members" /> : null}
        {state.status === "failed" ? <Failed what="members" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && shown.length === 0 ? (
          <Empty message={query.trim() ? "No one matches your search." : "Everyone in this group is already listed."} />
        ) : null}
        {shown.length > 0 ? (
          <RowGroup>
            {shown.map((person) => (
              <Row
                key={person.id}
                label={displayName(person)}
                leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                trailing={
                  <Button
                    kind="plain"
                    label="Add"
                    accessibilityLabel={`Add ${displayName(person)}`}
                    onPress={() => add(person)}
                    testID={`about-add-${person.id}`}
                  />
                }
              />
            ))}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
