import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";

import type { DirectoryPerson } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { anniversaryEntries, birthdayEntries, churchToday } from "@/screens/celebrationEntries";
import { CelebrationList } from "@/screens/CelebrationList";
import { directoryFilter } from "@/screens/directoryFilter";
import {
  genderOptions,
  householdsEmptyMessage,
  householdsList,
  membersEmptyMessage,
  membersList,
} from "@/screens/directoryList";
import { DirectoryViewSwitcher, ScopeChooser, type DirectoryView } from "@/screens/DirectoryViews";
import { TabHeader } from "@/screens/TabHeader";
import { GroupRoster, GroupsView, rosterPeople } from "@/screens/GroupsView";
import { labelsIn, LabelPills, spokenWithLabels } from "@/screens/groupSettings/LabelPills";
import { labelRefusal } from "@/screens/groupSettings/labelSelection";
import { managedGroup, PersonMemberActions } from "@/screens/groupSettings/MemberMenu";
import { Notice } from "@/screens/groupSettings/Notice";
import { rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { useMessagePerson } from "@/screens/messages/useMessagePerson";
import { HouseholdDetail, PersonDetail } from "@/screens/PersonDetail";
import { directoryMoreItems } from "@/screens/print/moreItems";
import { useSaveEveryone } from "@/screens/saveEveryone";
import { directoryOpenPath, paneDates, scopeChoice, scopedDirectory } from "@/screens/scopedDirectory";
import { householdOf, saveFromDirectory, useDirectory } from "@/screens/useDirectory";
import { useGroupDates } from "@/screens/useGroupDates";
import { useRosterFilter } from "@/screens/useRosterFilter";
import type { CelebrationWhen } from "@/shared/celebrations";
import { daysUntilNextOccurrence, formatDaysUntil, formatOccurrence } from "@/shared/directoryDates";
import { scopeValue } from "@/shared/directoryScope";
import type { GenderFilter } from "@/shared/genderFilter";
import { EMPTY_FILTER, filterButtonLabel, isEmptyFilter } from "@/shared/rosterFilter";
import { useStore } from "@/shared/store";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { displayName, initials } from "@/shared/names";
import { Avatar } from "@/ui/Avatar";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Segmented } from "@/ui/Segmented";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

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
  const [query, setQuery] = useState("");
  const [gender, setGender] = useState<GenderFilter>("all");
  const router = useRouter();
  const messagePerson = useMessagePerson();
  const saveEveryone = useSaveEveryone(group.groupId);
  const { state, controls, relativesOf, relativesFailed, refresh, refreshing, reload } = useDirectory("/g/[groupId]/directory");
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

  // Teams and labels belong to one group, so they filter only a scope that shows one.
  const scopedGroupId = choice.scope.kind === "group" ? choice.scope.groupId : null;
  const churchWide = choice.scope.kind === "org";
  // A contact saved church-wide names only the church.
  const contactGroupId = scopedGroupId ?? (churchWide ? null : group.groupId);
  // A person opened from a group's roster carries that group as a third key part.
  const selection = useSelection<Open>(
    (key) =>
      directoryOpenPath(key, { pageGroupId: group.groupId, membersView: view === "members", scopedGroupId, churchWide }) as Href,
  );
  const managesMembers = view === "members" && !!managedGroup(groups, scopedGroupId);
  const { roster, filter, awaitingRoster } = useRosterFilter(view === "members" ? scopedGroupId : null);
  const groupDates = useGroupDates(scopedGroupId);
  const [refreshes, setRefreshes] = useState(0);
  const refreshAll = () => {
    setDateChecks((n) => n + 1);
    refresh();
    roster.refresh();
    groupDates.refresh();
    setRefreshes((n) => n + 1);
  };
  // Adding, editing or removing a member changes the rosters and the labels shown here.
  const latestRefreshAll = useRef(refreshAll);
  useEffect(() => {
    latestRefreshAll.current = refreshAll;
  });
  useEffect(() => rosterChanges.subscribe(() => latestRefreshAll.current()), []);
  const refusal = useStore(labelRefusal);
  useFocusEffect(useCallback(() => () => labelRefusal.set(null), []));
  const members = membersList({
    people: scoped?.people ?? [],
    query,
    scopedGroupId,
    filter,
    index: roster.roster?.index ?? null,
    gender,
  });
  const households = householdsList(scoped?.households ?? [], query);
  const searches = view === "members" || view === "households";
  const clearFilters = () => {
    directoryFilter.set({ groupId: scopedGroupId, filter: EMPTY_FILTER });
    setGender("all");
    selection.clear();
  };

  const [openKind, openId, openFrom, openAs] = selection.selected?.split(":") ?? [];
  // On Members the open entry closes when a search or filter leaves that person out of the list, unless it was opened from a relative's entry.
  const openable = view === "members" && openAs !== "family" ? members.list : (directory?.people ?? []);
  const openPerson = openKind === "person" ? openable.find((p) => p.id === openId) : undefined;
  const openHousehold = openKind === "household" ? directory?.households.find((h) => h.id === openId) : undefined;
  const openRoster = openKind === "roster" ? groups.find((g) => g.groupId === openId) : undefined;
  // Cleared, not only hidden: a window that narrows would otherwise open the left-out person on a screen of their own.
  const leftOut = view === "members" && openKind === "person" && !!directory && !awaitingRoster && !openPerson;
  const clearSelection = selection.clear;
  useEffect(() => {
    if (leftOut) clearSelection();
  }, [leftOut, clearSelection]);
  const openPersonRow = (person: DirectoryPerson) => selection.open(`person:${person.id}`);
  const openRosterPerson = (rosterGroupId: string) => (person: DirectoryPerson) =>
    selection.open(`person:${person.id}:${rosterGroupId}`);

  const openRelative = (personId: string) =>
    directory?.people.some((p) => p.id === personId)
      ? () => selection.open(`person:${personId}:${openFrom ?? ""}:family`)
      : undefined;

  function list() {
    if (!directory || !scoped) return null;
    switch (view) {
      case "members":
        if (awaitingRoster) return <Loading label="Loading teams and labels" />;
        return members.list.length === 0 ? (
          <Empty
            message={membersEmptyMessage({ inAGroup: groups.length > 0, filtering: members.filtering, query })}
            action={members.filtering ? { label: "Clear filters", onPress: clearFilters } : undefined}
          />
        ) : (
          <RowGroup>
            {members.list.map((person) => {
              const familyName = householdOf(directory, person)?.family_name;
              const detail = familyName ? `${familyName} household` : null;
              const labels = roster.roster ? labelsIn(roster.roster.labels, roster.roster.index.labelsByProfile.get(person.id)) : [];
              return (
                <Row
                  key={person.id}
                  label={displayName(person)}
                  detail={detail}
                  below={<LabelPills labels={labels} />}
                  accessibilityLabel={spokenWithLabels(displayName(person), detail, labels)}
                  leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                  selected={selection.selected === `person:${person.id}`}
                  onPress={() => openPersonRow(person)}
                />
              );
            })}
          </RowGroup>
        );
      case "households":
        return households.length === 0 ? (
          <Empty message={householdsEmptyMessage({ inAGroup: groups.length > 0, query })} />
        ) : (
          <RowGroup>
            {households.map((household) => (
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
      <TabHeader
        title="Directory"
        add={
          managesMembers
            ? {
                label: "Add member",
                onPress: () =>
                  router.push({ pathname: `/g/${group.groupId}/directory/add-member`, params: { group: scopedGroupId } } as Href),
              }
            : undefined
        }
        // The file is the group's whatever the scope control shows.
        more={directoryMoreItems(Platform.OS, {
          saveEveryone,
          print: () => router.push(`/g/${group.groupId}/directory/print` as Href),
        })}
      />
      {searches ? (
        <Stack.SearchBar
          placeholder="Search by name"
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery("")}
        />
      ) : null}
      <Screen onRefresh={refreshAll} refreshing={refreshing} wide={selection.wide}>
        {refusal?.on === "directory" ? <Notice notice={refusal.notice} /> : null}
        <DirectoryViewSwitcher
          value={view}
          onChange={(next) => {
            setView(next);
            // The search field leaves the header with these views, and what was typed with it.
            if (next !== "members" && next !== "households") setQuery("");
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
        {directory && view === "members" ? (
          <View style={styles.controls}>
            <Segmented options={genderOptions(members.counts)} value={gender} onChange={setGender} />
            {roster.failed ? (
              <Text variant="callout" color={colors.muted}>
                Could not load teams and labels.
              </Text>
            ) : null}
            {roster.roster && roster.roster.teams.length + roster.roster.labels.length > 0 ? (
              <AdaptiveRow style={styles.filters}>
                <Button
                  kind="secondary"
                  testID="directory-filter"
                  label={filterButtonLabel(filter)}
                  accessibilityLabel={isEmptyFilter(filter) ? "Filter" : `Filter, ${filterButtonLabel(filter)}`}
                  onPress={() => router.push(`/g/${group.groupId}/directory/filter?group=${scopedGroupId}` as Href)}
                />
                {managesMembers && roster.roster.labels.length > 0 ? (
                  <Button
                    kind="secondary"
                    testID="directory-label-members"
                    label="Label members"
                    onPress={() =>
                      router.push({ pathname: `/g/${group.groupId}/directory/label-members`, params: { group: scopedGroupId, gender } } as Href)
                    }
                  />
                ) : null}
                {members.filtering ? <Button kind="plain" label="Clear filters" onPress={clearFilters} /> : null}
              </AdaptiveRow>
            ) : null}
          </View>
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
                  {view === "members" ? (
                    <PersonMemberActions key={openPerson.id} person={openPerson} groupId={scopedGroupId} orgName={directory.orgName} />
                  ) : null}
                  <PersonDetail
                    person={openPerson}
                    household={householdOf(directory, openPerson)}
                    viewerId={viewer.userId}
                    controls={controls}
                    dates={paneDates(groupDates.dates, openPerson.id, openFrom, scopedGroupId)}
                    onEdit={() => router.push("/profile/my-profile", { withAnchor: true })}
                    onSaveContact={saveFromDirectory(directory, {
                      group: groups.find((g) => g.groupId === (openFrom ?? contactGroupId)) ?? null,
                      timeZone: viewer.timeZone,
                    })}
                    onMessage={messagePerson(openPerson.id)}
                    relatives={relativesOf(openPerson.id)}
                    relativesFailed={relativesFailed}
                    onOpenRelative={openRelative}
                  />
                </DetailPane>
              ) : openHousehold ? (
                <DetailPane>
                  <HouseholdDetail
                    household={openHousehold}
                    people={directory.people}
                    viewerFamilyId={directory.viewerFamilyId}
                    today={today}
                    controls={controls}
                    onOpenPerson={openPersonRow}
                    onEdit={() => router.push("/profile/household", { withAnchor: true })}
                  />
                </DetailPane>
              ) : openRoster ? (
                <DetailPane>
                  <GroupRoster
                    name={openRoster.name}
                    people={rosterPeople(directory, openRoster.groupId)}
                    onOpenPerson={openRosterPerson(openRoster.groupId)}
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

const styles = StyleSheet.create({
  controls: { gap: space.md },
  filters: { gap: space.sm, flexWrap: "wrap" },
});
