import { Stack, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import type { DirectoryPerson } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { anniversaryEntries, birthdayEntries, churchToday } from "@/screens/celebrationEntries";
import { CelebrationList } from "@/screens/CelebrationList";
import { DirectoryViewSwitcher, ScopeChooser, type DirectoryView } from "@/screens/DirectoryViews";
import { GroupChip } from "@/screens/GroupChip";
import { GroupRoster, GroupsView, rosterPeople } from "@/screens/GroupsView";
import { HouseholdDetail, PersonDetail } from "@/screens/PersonDetail";
import { scopeChoice, scopedDirectory } from "@/screens/scopedDirectory";
import { householdOf, useDirectory } from "@/screens/useDirectory";
import type { CelebrationWhen } from "@/shared/celebrations";
import { daysUntilNextOccurrence, formatDaysUntil, formatOccurrence } from "@/shared/directoryDates";
import { scopeValue } from "@/shared/directoryScope";
import { displayName, initials } from "@/shared/names";
import { Avatar } from "@/ui/Avatar";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";

type Open = `person:${string}` | `household:${string}` | `roster:${string}`;

const PLACEHOLDER: Record<DirectoryView, string> = {
  members: "Choose someone to see their details.",
  households: "Choose a household to see it here.",
  birthdays: "Choose someone to see their details.",
  anniversaries: "Choose a household to see it here.",
  groups: "Choose one of your groups to see who's in it.",
};

export default function Directory() {
  const { viewer, group } = useGroup();
  const { groups } = useMember();
  const [view, setView] = useState<DirectoryView>("members");
  const [chosenScope, setChosenScope] = useState<string | null>(null);
  const [when, setWhen] = useState<CelebrationWhen>("all");
  const [includeNonAttendees, setIncludeNonAttendees] = useState(false);
  const { state, refresh, refreshing, reload } = useDirectory("/g/[groupId]/directory");
  const selection = useSelection<Open>((key) => {
    const [kind, id] = key.split(":");
    return `/g/${group.groupId}/directory/${kind}/${id}` as Href;
  });
  // Tab screens stay mounted across the church's midnight and while the app sleeps, so the date is read
  // again each minute, on return, and on a pull to refresh; it changes only when the day does.
  const [dateChecks, setDateChecks] = useState(0);
  useEffect(() => {
    const check = () => setDateChecks((n) => n + 1);
    const timer = setInterval(check, 60_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") check();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const todayTime = useMemo(() => churchToday(viewer.timeZone).getTime(), [viewer.timeZone, dateChecks]);
  const today = useMemo(() => new Date(todayTime), [todayTime]);
  const [refreshes, setRefreshes] = useState(0);
  const refreshAll = () => {
    setDateChecks((n) => n + 1);
    refresh();
    setRefreshes((n) => n + 1);
  };

  const directory = state.status === "ready" ? state.data : null;
  const choice = scopeChoice({
    memberships: groups,
    activeGroupId: group.groupId,
    orgVisible: directory?.orgVisible ?? false,
    orgName: directory?.orgName ?? "",
    chosen: chosenScope,
  });
  const membershipIds = groups.map((g) => g.groupId);
  const scoped = directory ? scopedDirectory(directory, choice.scope, membershipIds) : null;

  const [openKind, openId] = selection.selected?.split(":") ?? [];
  const openPerson = openKind === "person" ? directory?.people.find((p) => p.id === openId) : undefined;
  const openHousehold = openKind === "household" ? directory?.households.find((h) => h.id === openId) : undefined;
  const openRoster = openKind === "roster" ? groups.find((g) => g.groupId === openId) : undefined;
  const openPersonRow = (person: DirectoryPerson) => selection.open(`person:${person.id}`);

  function list() {
    if (!directory || !scoped) return null;
    switch (view) {
      case "members":
        return scoped.people.length === 0 ? (
          <Empty message="No members to show." />
        ) : (
          <RowGroup>
            {scoped.people.map((person) => {
              const household = householdOf(directory, person);
              return (
                <Row
                  key={person.id}
                  label={displayName(person)}
                  detail={household?.family_name ? `${household.family_name} household` : null}
                  leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                  selected={selection.selected === `person:${person.id}`}
                  onPress={() => openPersonRow(person)}
                />
              );
            })}
          </RowGroup>
        );
      case "households":
        return scoped.households.length === 0 ? (
          <Empty message="No households to show." />
        ) : (
          <RowGroup>
            {scoped.households.map((household) => (
              <Row
                key={household.id}
                label={household.family_name ?? "Household"}
                detail={household.people.map((p) => p.preferred_name || p.first_name).filter(Boolean).join(", ")}
                leading={<Avatar initials={(household.family_name ?? "?").slice(0, 1)} size={40} photo={household.photo_url} />}
                selected={selection.selected === `household:${household.id}`}
                onPress={() => selection.open(`household:${household.id}`)}
              />
            ))}
          </RowGroup>
        );
      case "birthdays":
        return (
          <>
            <CelebrationList
              noun="birthdays"
              entries={birthdayEntries(scoped.people, scoped.households, includeNonAttendees)}
              when={when}
              today={today}
              onChangeWhen={setWhen}
              renderRow={(entry, soon) => {
                const date = formatOccurrence(entry.month, entry.day, today);
                const marker = soon ? formatDaysUntil(daysUntilNextOccurrence(entry.month, entry.day, today)) : null;
                return (
                  <Row
                    label={entry.name}
                    detail={marker ? `${date} · ${marker}` : date}
                    selected={selection.selected === entry.open}
                    onPress={() => selection.open(entry.open)}
                  />
                );
              }}
            />
            <SwitchRow
              label="Also show household members who don't attend a group"
              value={includeNonAttendees}
              onChange={setIncludeNonAttendees}
            />
          </>
        );
      case "anniversaries":
        return (
          <CelebrationList
            noun="anniversaries"
            entries={anniversaryEntries(scoped.households, today)}
            when={when}
            today={today}
            onChangeWhen={setWhen}
            renderRow={(entry, soon) => {
              const parts = [formatOccurrence(entry.month, entry.day, today)];
              if (entry.marriedYear !== null) parts.push(`Married ${entry.marriedYear}`);
              if (soon && entry.years !== null) parts.push(`${entry.years} years`);
              return (
                <Row
                  label={entry.coupleName}
                  detail={parts.join(" · ")}
                  selected={selection.selected === entry.open}
                  onPress={() => selection.open(entry.open)}
                />
              );
            }}
          />
        );
      case "groups":
        return (
          <GroupsView
            directory={directory}
            memberships={groups}
            refreshes={refreshes}
            selected={openRoster?.groupId ?? null}
            onOpen={(groupId) => selection.open(`roster:${groupId}`)}
          />
        );
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: "Directory", headerTitle: () => <GroupChip /> }} />
      <Screen onRefresh={refreshAll} refreshing={refreshing} wide={selection.wide}>
        <DirectoryViewSwitcher
          value={view}
          onChange={(next) => {
            setView(next);
            selection.clear();
          }}
        />
        {directory && choice.showControl && view !== "groups" ? (
          <ScopeChooser
            options={choice.options}
            value={scopeValue(choice.scope)}
            onChange={(next) => {
              setChosenScope(next);
              selection.clear();
            }}
          />
        ) : null}
        {state.status === "loading" ? <Loading label="Loading the directory" /> : null}
        {state.status === "failed" ? <Failed what="the directory" reference={state.reference} onRetry={reload} /> : null}
        {directory ? (
          <ListDetail
            wide={selection.wide}
            placeholder={PLACEHOLDER[view]}
            list={list()}
            detail={
              openPerson ? (
                <DetailPane>
                  <PersonDetail person={openPerson} household={householdOf(directory, openPerson)} />
                </DetailPane>
              ) : openHousehold ? (
                <DetailPane>
                  <HouseholdDetail household={openHousehold} />
                </DetailPane>
              ) : openRoster ? (
                <DetailPane>
                  <GroupRoster
                    name={openRoster.name}
                    people={rosterPeople(directory, openRoster.groupId)}
                    onOpenPerson={openPersonRow}
                  />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
