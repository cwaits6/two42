import { StyleSheet } from "react-native";

import type { Viewer } from "@/data/types";
import { BLOCK_EXCEPTIONS, readBlockedPeople, setBlocked, useBlockedIds } from "@/screens/messages/blocks";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** The people the member blocked, each with Unblock. */
export function BlockedPeople({ viewer }: { viewer: Viewer }) {
  const colors = useColors();
  const styles = useStyles();
  const { state, reload, refresh, refreshing } = useLoad(
    async () => backend.blockedNames(viewer, await readBlockedPeople(viewer)),
    [viewer.userId],
    "/profile/blocked-people",
  );
  // Kept in step by every Block and Unblock, so a row leaves as soon as its unblock lands.
  const blockedIds = useBlockedIds(viewer);
  const people = state.status === "ready" ? state.data.filter((p) => !blockedIds || blockedIds.has(p.id)) : [];

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Text variant="callout" color={colors.muted}>
        {`You don’t see the prayer requests or comments of someone you blocked. ${BLOCK_EXCEPTIONS} They aren’t told.`}
      </Text>
      {state.status === "loading" ? <Loading rows={2} label="Loading the people you blocked" /> : null}
      {state.status === "failed" ? <Failed what="the people you blocked" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && people.length === 0 ? <Empty message="You haven’t blocked anyone." /> : null}
      {people.length > 0 ? (
        <RowGroup>
          {people.map((person) => (
            // Stacks at large text sizes, so a long name keeps whole words beside a wide button.
            <AdaptiveRow key={person.id} style={styles.person}>
              <Text variant="body" color={colors.espresso} style={adaptiveText} testID="blocked-person">
                {person.name}
              </Text>
              <Button
                kind="secondary"
                label="Unblock"
                accessibilityLabel={`Unblock ${person.firstName}`}
                onPress={() => void setBlocked(viewer, { id: person.id, firstName: person.firstName }, false)}
                testID={`unblock-${person.id}`}
              />
            </AdaptiveRow>
          ))}
        </RowGroup>
      ) : null}
    </Screen>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    person: {
      minHeight: MIN_TARGET + 8,
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
  }),
);
