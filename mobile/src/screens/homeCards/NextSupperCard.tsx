import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { REPLY_LABELS, supperWhen } from "@/shared/supperLabels";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

const MAX_TIMER = 2 ** 31 - 1;

/**
 * Home's card for the viewer's next supper in the group. It reads on its own,
 * so it fails alone. `refreshing` is Home's own pull to refresh.
 */
export function NextSupperCard({ refreshing = false }: { refreshing?: boolean }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(() => backend.nextSupper(viewer, group.groupId), [group.groupId], "/g/[groupId]");
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  useEffect(() => {
    if (refreshing) again.current();
  }, [refreshing]);
  // A reply or a moved supper changes the card by the time Home is back in front.
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );

  // Once the shown supper starts it is no longer the next one, so the card reads again then.
  const startsAt = state.status === "ready" ? (state.data?.startsAt ?? null) : null;
  useEffect(() => {
    if (!startsAt) return;
    const wait = new Date(startsAt).getTime() - Date.now() + 1000;
    // Beyond what a timer can hold, focus and pull to refresh read it again first.
    if (!(wait > 0 && wait <= MAX_TIMER)) return;
    const timer = setTimeout(() => again.current(), wait);
    return () => clearTimeout(timer);
  }, [startsAt]);

  if (state.status === "failed") return <Failed what="your next supper" reference={state.reference} onRetry={reload} />;
  const supper = state.status === "ready" ? state.data : null;
  if (!supper) return null;

  const rows: [string, string][] = [
    ["Host", supper.isHost ? "You" : (supper.hostNames ?? "Not chosen yet")],
    ...(supper.address ? ([["Address", supper.address]] as [string, string][]) : []),
    ["Your reply", supper.reply ? REPLY_LABELS[supper.reply] : "No reply yet"],
    ...(supper.bringing ? ([["You're bringing", supper.bringing]] as [string, string][]) : []),
  ];
  return (
    <Card style={styles.card} testID="next-supper-card">
      <View>
        <Text variant="eyebrow" color={colors.marigoldText}>
          YOUR NEXT SUPPER
        </Text>
        <Text variant="heading">{supperWhen(supper.startsAt, viewer.timeZone)}</Text>
        <Text variant="caption" color={colors.muted}>
          {supper.rotationTitle}
        </Text>
      </View>
      {rows.map(([term, value]) => (
        <View key={term}>
          <Text variant="caption" color={colors.muted}>
            {term}
          </Text>
          <Text selectable={term === "Address"}>{value}</Text>
        </View>
      ))}
      <Button
        kind="secondary"
        label="Open Supper club"
        onPress={() => router.push(`/g/${group.groupId}/group/supper-club` as Href, { withAnchor: true })}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
});
