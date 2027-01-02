import { useLocalSearchParams, useRouter } from "expo-router";
import { Icon } from "@/ui/Icon";
import { Platform, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { directoryFilter, filterFor } from "@/screens/directoryFilter";
import { useGroupRoster } from "@/screens/useGroupRoster";
import { EMPTY_FILTER, isEmptyFilter, toggleInSet, type RosterFilter } from "@/shared/rosterFilter";
import { useStore } from "@/shared/store";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** The Members filter: the teams and labels of the one group shown, each a row that checks. */
export default function DirectoryFilter() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // Android's sheet runs under the bar at the bottom of the phone.
  const content = [styles.content, Platform.OS === "android" && { paddingBottom: space.lg + insets.bottom }];
  const { group: groupId } = useLocalSearchParams<{ group: string }>();
  const router = useRouter();
  const { roster, loading, failed, reload } = useGroupRoster(groupId ?? null);
  const filter = filterFor(useStore(directoryFilter), groupId ?? null);
  const change = (next: RosterFilter) => directoryFilter.set({ groupId: groupId ?? null, filter: next });
  const check = <Icon name="check" size={18} tintColor={colors.clayText} />;
  const none = !!roster && roster.teams.length + roster.labels.length === 0;

  return (
    <ScrollView style={styles.page} contentContainerStyle={content}>
      <Text variant="title">Filter</Text>
      {loading ? <Loading rows={1} label="Loading teams and labels" /> : null}
      {failed ? <Empty message="Could not load teams and labels." action={{ label: "Try again", onPress: reload }} /> : null}
      {none ? <Empty message="This group has no teams or labels." /> : null}
      {roster && roster.teams.length > 0 ? (
        <RowGroup title="Teams">
          {roster.teams.map((team) => {
            const chosen = filter.teamIds.has(team.id);
            return (
              <Row
                key={team.id}
                testID={`filter-team-${team.name}`}
                label={team.name}
                selected={chosen}
                trailing={chosen ? check : <></>}
                onPress={() => change({ ...filter, teamIds: toggleInSet(filter.teamIds, team.id) })}
              />
            );
          })}
        </RowGroup>
      ) : null}
      {roster && roster.labels.length > 0 ? (
        <RowGroup title="Labels">
          {roster.labels.map((label) => {
            const chosen = filter.labelIds.has(label.id);
            return (
              <Row
                key={label.id}
                testID={`filter-label-${label.name}`}
                label={label.name}
                selected={chosen}
                trailing={chosen ? check : <></>}
                onPress={() => change({ ...filter, labelIds: toggleInSet(filter.labelIds, label.id) })}
              />
            );
          })}
        </RowGroup>
      ) : null}
      {roster && !none ? (
        <>
          <Text variant="callout" color={colors.muted}>
            Leaders set teams and labels in Group settings.
          </Text>
          <Button kind="secondary" label="Clear filters" disabled={isEmptyFilter(filter)} onPress={() => change(EMPTY_FILTER)} />
        </>
      ) : null}
      <Button label="Done" onPress={() => router.back()} testID="filter-done" />
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  }),
);
