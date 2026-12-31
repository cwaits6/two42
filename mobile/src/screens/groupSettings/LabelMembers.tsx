import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { genderOptions, membersEmptyMessage, membersList } from "@/screens/directoryList";
import { directoryFilter } from "@/screens/directoryFilter";
import { useRosterFilter } from "@/screens/useRosterFilter";
import { backend } from "@/services";
import type { GenderFilter } from "@/shared/genderFilter";
import { displayName, initials } from "@/shared/names";
import { EMPTY_FILTER, filterButtonLabel, isEmptyFilter, toggleInSet } from "@/shared/rosterFilter";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { READABLE_WIDTH, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { CheckRow } from "@/ui/CheckRow";
import { KeyboardSpace } from "@/ui/KeyboardSpace";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { LabelPills, labelsIn, spokenWithLabels } from "./LabelPills";
import { chosenIn, genderFrom, labelIndex, labelRefusal, labelSelection } from "./labelSelection";
import { managedGroup } from "./MemberMenu";
import { Notice } from "./Notice";
import { rosterChanges } from "./peopleChanges";

const ROUTE = "/g/[groupId]/directory";

export const CANT_LABEL = "You can't label members in this group.";

/** Label members: choose people in one group, then apply or remove its labels for all of them. */
export function LabelMembers() {
  const colors = useColors();
  const searchColors = useSearchColors();
  const styles = useStyles();
  const params = useLocalSearchParams<{ group?: string; gender?: string }>();
  const { viewer, group: active } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const group = managedGroup(groups, params.group);
  const groupId = group?.groupId ?? null;
  const people = useLoad(
    async () => (groupId ? (await backend.directory(viewer, groups.map((g) => g.groupId))).people : []),
    [groupId],
    ROUTE,
  );
  const members = useLoad(async () => (groupId ? backend.memberAdmin(viewer, groupId) : null), [groupId], ROUTE);
  const { roster, filter, awaitingRoster } = useRosterFilter(groupId);
  const [query, setQuery] = useState("");
  const [gender, setGender] = useState<GenderFilter>(() => genderFrom(params.gender));
  const selection = useStore(labelSelection);
  const refusal = useStore(labelRefusal);

  // Each opening starts with no one chosen.
  useEffect(() => {
    labelSelection.set({ groupId, chosen: new Set() });
    labelRefusal.set(null);
    return () => {
      labelSelection.set({ groupId: null, chosen: new Set() });
      labelRefusal.set(null);
    };
  }, [groupId]);

  const refreshMembers = members.refresh;
  const refreshRoster = roster.refresh;
  useEffect(
    () =>
      rosterChanges.subscribe(() => {
        refreshMembers();
        refreshRoster();
      }),
    [refreshMembers, refreshRoster],
  );

  const admin = members.state.status === "ready" ? members.state.data : null;
  const inGroup = new Set(admin?.memberships.map((m) => m.profileId));
  const index = admin ? labelIndex(admin.applied) : null;
  const chosen = chosenIn(selection, groupId, admin?.memberships ?? []);
  const shown = membersList({
    people: people.state.status === "ready" ? people.state.data.filter((p) => inGroup.has(p.id)) : [],
    query,
    scopedGroupId: groupId,
    filter,
    index: roster.roster?.index ?? null,
    gender,
  });
  const failed = [people, members].find((load) => load.state.status === "failed");
  const ready = !!admin && people.state.status === "ready";
  const clearFilters = () => {
    directoryFilter.set({ groupId, filter: EMPTY_FILTER });
    setGender("all");
  };

  return (
    <>
      <Stack.Screen options={{ title: "Label members" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {group ? (
        <Stack.SearchBar
          {...searchColors}
          placeholder="Search by name"
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery("")}
        />
      ) : null}
      <KeyboardSpace>
        <View style={styles.page}>
          {/* First in the page, or the iPhone's header and search bar would cover its top. */}
          <Screen
            onRefresh={() => {
              people.refresh();
              members.refresh();
              roster.refresh();
            }}
            refreshing={people.refreshing}
          >
            {!group ? <Empty message={CANT_LABEL} /> : null}
            {group && failed?.state.status === "failed" ? (
              <Failed
                what="members"
                reference={failed.state.reference}
                onRetry={() => {
                  for (const load of [people, members]) if (load.state.status === "failed") load.reload();
                }}
              />
            ) : null}
            {group && ready ? (
              <View style={styles.controls}>
                <Segmented options={genderOptions(shown.counts)} value={gender} onChange={setGender} />
                {roster.failed ? (
                  <View style={styles.rosterFailed}>
                    <Text variant="callout" color={colors.muted}>
                      Could not load teams and labels.
                    </Text>
                    <Button kind="plain" label="Try again" onPress={roster.reload} />
                  </View>
                ) : null}
                {roster.roster && roster.roster.teams.length + roster.roster.labels.length > 0 ? (
                  <AdaptiveRow style={styles.filters}>
                    <Button
                      kind="secondary"
                      testID="label-members-filter"
                      label={filterButtonLabel(filter)}
                      accessibilityLabel={isEmptyFilter(filter) ? "Filter" : `Filter, ${filterButtonLabel(filter)}`}
                      onPress={() => router.push(`/g/${active.groupId}/directory/filter?group=${group.groupId}` as Href)}
                    />
                    {shown.filtering ? <Button kind="plain" label="Clear filters" onPress={clearFilters} /> : null}
                  </AdaptiveRow>
                ) : null}
              </View>
            ) : null}
            {group && !failed && (!ready || awaitingRoster) ? (
              <Loading label={ready ? "Loading teams and labels" : "Loading members"} />
            ) : null}
            {group && ready && !awaitingRoster && shown.list.length === 0 ? (
              <Empty
                message={membersEmptyMessage({ inAGroup: true, filtering: shown.filtering, query })}
                action={shown.filtering ? { label: "Clear filters", onPress: clearFilters } : undefined}
              />
            ) : null}
            {group && ready && !awaitingRoster && shown.list.length > 0 ? (
              <RowGroup>
                {shown.list.map((person) => {
                  const name = displayName(person);
                  const labels = labelsIn(admin.labels, index?.labelsByProfile.get(person.id));
                  return (
                    <CheckRow
                      key={person.id}
                      label={name}
                      leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                      below={<LabelPills labels={labels} />}
                      accessibilityLabel={spokenWithLabels(name, null, labels)}
                      checked={chosen.has(person.id)}
                      onToggle={() => labelSelection.set({ groupId, chosen: toggleInSet(chosen, person.id) })}
                      testID={`label-person-${person.id}`}
                    />
                  );
                })}
              </RowGroup>
            ) : null}
          </Screen>
          {group && ready ? (
            <View
              style={[styles.bar, { paddingBottom: Platform.OS === "ios" ? Math.max(insets.bottom, space.md) : space.md }]}
              testID="label-members-bar"
            >
              {refusal?.on === "label-members" && refusal.groupId === groupId ? (
                <View style={styles.notice}>
                  <Notice notice={refusal.notice} />
                </View>
              ) : null}
              <AdaptiveRow style={styles.barRow}>
                <Text variant="bodyStrong" accessibilityLiveRegion="polite" style={adaptiveText} testID="label-members-count">
                  {`${chosen.size} selected`}
                </Text>
                {admin.labels.length > 0 ? (
                  <Button
                    label="Labels"
                    disabled={chosen.size === 0}
                    onPress={() => {
                      labelRefusal.set(null);
                      router.push(`/g/${active.groupId}/directory/label-choices?group=${group.groupId}` as Href);
                    }}
                    testID="label-members-labels"
                  />
                ) : null}
              </AdaptiveRow>
            </View>
          ) : null}
        </View>
      </KeyboardSpace>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.paper },
    controls: { gap: space.md },
    rosterFailed: { alignItems: "flex-start", gap: space.sm },
    filters: { gap: space.sm, flexWrap: "wrap" },
    bar: {
      paddingTop: space.md,
      paddingHorizontal: space.lg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
      backgroundColor: colors.card,
    },
    notice: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center", marginBottom: space.md },
    barRow: { gap: space.md, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  }),
);
