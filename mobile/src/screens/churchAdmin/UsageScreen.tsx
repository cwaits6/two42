import { Stack } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { DEFAULT_PERIOD, HIDDEN_COUNT, rankUsage, SMALLEST_SHOWN, USAGE_PERIODS, type RankedUsage, type UsagePeriod } from "@/shared/usage";
import { USAGE_KINDS, type UsageKind } from "@/shared/usageKinds";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";

const ROUTE = "/profile/admin/usage";

const LIST_COPY: Record<UsageKind, { title: string; empty: (days: UsagePeriod) => string }> = {
  view: { title: "Most opened pages", empty: (days) => `No pages opened in the last ${days} days.` },
  error: { title: "Pages with errors", empty: (days) => `No errors in the last ${days} days.` },
};

const PERIODS = USAGE_PERIODS.map((period) => ({ value: String(period) as `${UsagePeriod}`, label: `Last ${period} days` }));

function RankedList({ title, rows, empty }: { title: string; rows: RankedUsage[]; empty: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <RowGroup title={title}>
      {rows.length === 0 ? (
        <View style={styles.row}>
          <Text variant="body" color={colors.muted}>
            {empty}
          </Text>
        </View>
      ) : null}
      {rows.map((row) => (
        <View key={row.pattern} accessible accessibilityLabel={`${row.pattern}, ${row.shown}`}>
          <AdaptiveRow style={styles.row}>
            <Text variant="body" style={adaptiveText}>
              {row.pattern}
            </Text>
            <Text variant="bodyStrong">{row.shown}</Text>
          </AdaptiveRow>
        </View>
      ))}
    </RowGroup>
  );
}

function Usage() {
  const colors = useColors();
  const viewer = useViewer();
  const [days, setDays] = useState<UsagePeriod>(DEFAULT_PERIOD);
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchUsage(viewer, days), [viewer.userId, days], ROUTE);
  const ranked = state.status === "ready" ? rankUsage(state.data) : null;

  return (
    <>
      <Stack.Screen options={{ title: "Usage" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          {`How often each page was opened, and how often one couldn't load, across the whole church. Counts under ${SMALLEST_SHOWN} show as ${HIDDEN_COUNT}.`}
        </Text>
        <Segmented options={PERIODS} value={String(days) as `${UsagePeriod}`} onChange={(next) => setDays(Number(next) as UsagePeriod)} />
        {state.status === "loading" ? <Loading label="Loading usage" /> : null}
        {state.status === "failed" ? <Failed what="usage" reference={state.reference} onRetry={reload} /> : null}
        {ranked
          ? USAGE_KINDS.map((kind) => (
              <RankedList key={kind} title={LIST_COPY[kind].title} rows={ranked[kind]} empty={LIST_COPY[kind].empty(days)} />
            ))
          : null}
      </Screen>
    </>
  );
}

/** Usage: how often each page was opened and failed across the church, as the web's page counts it. */
export function UsageScreen() {
  return (
    <AdminOnly>
      <Usage />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET,
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
  }),
);
