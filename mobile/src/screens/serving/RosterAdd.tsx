import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";

import type { ServingWriteResult, TeamRosterPerson } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { backend } from "@/services";
import { personInitials, personName, spouseFirstName } from "@/shared/servingDisplay";
import { spouseAmong } from "@/shared/teamRoster";
import { useLoad } from "@/shared/useLoad";
import { showActionSheet } from "@/ui/actionSheet";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Empty, Failed, Loading } from "@/ui/States";

import { Notice } from "./Notice";
import { matchesQuery } from "./teamManage";

const ROUTE = "/g/[groupId]/group/serving/roster-add";

/** The group's members who are not on the team, each with Add; the header's search bar narrows them. */
export function RosterAdd() {
  const { teamId, name: teamName = "", ask } = useLocalSearchParams<{ teamId: string; name?: string; ask?: string }>();
  const { viewer, group } = useGroup();
  const searchColors = useSearchColors();
  const { state, reload, refresh } = useLoad(() => backend.servingTeamRoster(viewer, group, teamId), [group.groupId, teamId], ROUTE);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<ServingWriteResult | null>(null);
  const read = state.status === "ready" ? state.data : null;
  // Hides people already added until a roster read newer than the one on screen lands, so Add
  // can't be pressed for them twice and someone removed elsewhere later can be added again.
  const [accepted, setAccepted] = useState<{ ids: ReadonlySet<string>; read: typeof read }>({
    ids: new Set(),
    read: null,
  });
  const shownRead = useRef(read);
  useEffect(() => {
    shownRead.current = read;
  });

  async function add(...people: TeamRosterPerson[]) {
    setBusy(people[0].id);
    setNotice(null);
    const added: string[] = [];
    const addedIds: string[] = [];
    let failed: ServingWriteResult | null = null;
    for (const person of people) {
      const name = personName(person);
      const result = await backend
        .servingSetMember({ id: person.id, name }, { id: teamId, name: teamName }, true)
        .catch(() => ({ ok: false, message: `Couldn't add ${name} to ${teamName}. Try again.` }));
      if (!result.ok) {
        failed = result;
        break;
      }
      added.push(name);
      addedIds.push(person.id);
    }
    if (addedIds.length > 0) {
      const onScreen = shownRead.current;
      setAccepted((prev) => ({
        ids: new Set([...(prev.read === onScreen ? prev.ids : []), ...addedIds]),
        read: onScreen,
      }));
    }
    setBusy(null);
    setNotice(failed ?? { ok: true, message: `Added ${added.join(" and ")} to ${teamName}.` });
    if (added.length > 0) {
      publishServingChange();
      refresh();
    }
  }

  /** Asks about both when the person's spouse is known, in the group and not on the team, as the team page does. */
  function offer(person: TeamRosterPerson, candidates: TeamRosterPerson[], coupleHouseholds: string[]) {
    const spouse = ask === "1" ? spouseAmong(person, candidates, coupleHouseholds) : null;
    if (!spouse) {
      void add(person);
      return;
    }
    showActionSheet(
      {
        title: `Also add ${personName(spouse)}?`,
        options: ["Add both", `Just ${spouseFirstName(person)}`, "Cancel"],
        cancelButtonIndex: 2,
      },
      (chosen) => {
        if (chosen === 0) void add(person, spouse as TeamRosterPerson);
        else if (chosen === 1) void add(person);
      },
    );
  }

  const candidates = read
    ? read.candidates.filter((p) => accepted.read !== read || !accepted.ids.has(p.id))
    : [];
  const shown = candidates.filter((p) => matchesQuery(p, personName(p), query));

  return (
    <>
      <Stack.Screen
        options={{
          title: teamName ? `Add to ${teamName}` : "Add person",
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Search people to add",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          },
        }}
      />
      <Screen>
        <Notice result={notice} />
        {state.status === "loading" ? <Loading label="Loading members" /> : null}
        {state.status === "failed" ? <Failed what="the team roster" reference={state.reference} onRetry={reload} /> : null}
        {read && shown.length === 0 ? (
          <Empty
            message={query.trim() ? "No one matches your search." : `Everyone in ${group.name} is already on ${teamName}.`}
          />
        ) : null}
        {read && shown.length > 0 ? (
          <RowGroup>
            {shown.map((person) => {
              const name = personName(person);
              return (
                <Row
                  key={person.id}
                  label={name}
                  detail={person.has_login ? null : "No account"}
                  leading={<Avatar initials={personInitials(person)} size={40} photo={person.avatar_url} />}
                  trailing={
                    <Button
                      kind="plain"
                      label="Add"
                      accessibilityLabel={`Add ${name} to ${teamName}`}
                      busy={busy === person.id}
                      disabled={busy !== null}
                      onPress={() => offer(person, candidates, read.coupleHouseholds)}
                      testID={`roster-add-${person.id}`}
                    />
                  }
                />
              );
            })}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
