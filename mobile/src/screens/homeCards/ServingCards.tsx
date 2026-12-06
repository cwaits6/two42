import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import type { ServingCard } from "@/shared/servingCards";
import { useLoad } from "@/shared/useLoad";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

/** The ask, or once the viewer is on a date in the window, a plain card without the Clay button. */
function Ask({ card, onOpen }: { card: ServingCard; onOpen: () => void }) {
  if (card.signedUp) {
    return (
      <Card testID={`home-serving-${card.teamId}`}>
        <Text variant="heading">{card.title}</Text>
        <AdaptiveRow style={styles.signedUp}>
          <View style={styles.status}>
            <SymbolView name="checkmark.circle.fill" size={20} tintColor={colors.success} />
            <Text variant="bodyStrong">You’re signed up</Text>
          </View>
          <Button kind="plain" label="See open dates" onPress={onOpen} />
        </AdaptiveRow>
      </Card>
    );
  }
  return (
    <View style={styles.ask} testID={`home-serving-${card.teamId}`}>
      <View style={styles.askText}>
        <Text variant="heading">{card.title}</Text>
        <Text variant="callout" color={colors.muted}>
          {card.detail}
        </Text>
      </View>
      <Button label="See open dates" onPress={onOpen} />
    </View>
  );
}

/**
 * Home's serving cards: one for each team the member is on that has an open
 * date, two at most. They read on their own, so a failure here leaves the
 * rest of Home standing. `refreshing` is Home's own pull to refresh.
 */
export function ServingCards({ refreshing = false }: { refreshing?: boolean }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(
    () => backend.servingHome(viewer, group),
    [group.groupId, group.isLeader],
    "/g/[groupId]",
  );
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  useEffect(() => {
    if (refreshing) again.current();
  }, [refreshing]);
  // A date taken on the team's page changes the card by the time Home is back in front.
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );
  if (state.status === "failed") return <Failed what="serving dates" reference={state.reference} onRetry={reload} />;
  if (state.status !== "ready" || state.data.length === 0) return null;
  return (
    <>
      {state.data.map((card) => (
        <Ask
          key={card.teamId}
          card={card}
          onOpen={() => router.push(`/g/${group.groupId}/group/serving/${card.teamId}` as Href, { withAnchor: true })}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  ask: { backgroundColor: colors.panel, borderRadius: radius.lg, padding: space.lg, gap: space.md },
  askText: { gap: space.xs },
  signedUp: { justifyContent: "space-between", gap: space.sm },
  status: { ...adaptiveText, flexDirection: "row", alignItems: "center", gap: space.sm },
});
