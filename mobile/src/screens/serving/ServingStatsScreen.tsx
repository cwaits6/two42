import { Redirect, Stack, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { managesTeams, type ServingStatsRead } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { statsRange, todayIn, type StatsRange } from "@/shared/servingDates";
import { RANGES } from "@/shared/servingStatsRanges";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const ROUTE = "/g/[groupId]/group/serving/stats";

/** "12 turns served by 5 members" */
export function statsSummary(rows: ServingStatsRead["rows"]): string {
  const turns = rows.reduce((sum, r) => sum + r.total, 0);
  return `${turns} ${turns === 1 ? "turn" : "turns"} served by ${rows.length} ${rows.length === 1 ? "member" : "members"}`;
}

/** "Serving Team 3, Welcome Team 1": a member's turns on each team, in the teams' order. */
export function teamCounts(teams: ServingStatsRead["teams"], counts: Record<string, number>): string {
  return teams
    .filter((t) => counts[t.team_id])
    .map((t) => `${t.name} ${counts[t.team_id]}`)
    .join(", ");
}

/**
 * Who has served: each member's turns on each team people sign up for. The
 * web's table is too wide for a phone, so each member is a row with their
 * total and their turns by team beneath.
 */
export function ServingStatsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const [range, setRange] = useState<StatsRange>("thisYear");
  const { state, reload, refresh, refreshing } = useLoad(
    () => {
      const { start, end } = statsRange(range, todayIn(viewer.timeZone));
      return backend.servingStats(viewer, group, start, end);
    },
    [group.groupId, range],
    ROUTE,
  );
  if (!managesTeams(group)) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const read = state.status === "ready" ? state.data : null;

  return (
    <>
      <Stack.Screen options={{ title: "Who has served" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          How often each member has served on each team people can sign up for.
        </Text>
        <Segmented options={RANGES} value={range} onChange={setRange} />
        {state.status === "loading" ? <Loading rows={2} label="Loading serving history" /> : null}
        {state.status === "failed" ? <Failed what="serving history" reference={state.reference} onRetry={reload} /> : null}
        {read && read.teams.length === 0 ? <Empty message="No teams let people sign up yet." /> : null}
        {read && read.teams.length > 0 && read.rows.length === 0 ? <Empty message="No one has served in this period." /> : null}
        {read && read.teams.length > 0 && read.rows.length > 0 ? (
          <Card style={styles.card} testID="serving-stats">
            <Text variant="heading">{statsSummary(read.rows)}</Text>
            {read.rows.map((row) => (
              <View key={row.profileId} style={styles.row} accessible>
                <AdaptiveRow style={styles.head}>
                  <Text variant="bodyStrong" style={adaptiveText}>
                    {row.name}
                  </Text>
                  <Text variant="bodyStrong" color={colors.clayText}>
                    {String(row.total)}
                  </Text>
                </AdaptiveRow>
                <Text variant="callout" color={colors.muted}>
                  {teamCounts(read.teams, row.counts)}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    card: { gap: 0 },
    row: {
      gap: space.xs,
      paddingVertical: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    head: { gap: space.md },
  }),
);
