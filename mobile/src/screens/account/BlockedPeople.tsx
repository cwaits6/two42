import type { Viewer } from "@/data/types";
import { setBlocked, useBlockedIds } from "@/screens/messages/blocks";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** The people the member blocked, each with Unblock. */
export function BlockedPeople({ viewer }: { viewer: Viewer }) {
  const { state, reload, refresh, refreshing } = useLoad(
    async () => backend.blockedNames(viewer, await backend.blockedPeople(viewer)),
    [viewer.userId],
    "/profile/blocked-people",
  );
  // Kept in step by every Block and Unblock, so a row leaves as soon as its unblock lands.
  const blockedIds = useBlockedIds(viewer);
  const people = state.status === "ready" ? state.data.filter((p) => !blockedIds || blockedIds.has(p.id)) : [];

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Text variant="callout" color={colors.muted}>
        You don’t see the prayer requests or comments of someone you blocked. They aren’t told.
      </Text>
      {state.status === "loading" ? <Loading rows={2} label="Loading the people you blocked" /> : null}
      {state.status === "failed" ? <Failed what="the people you blocked" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && people.length === 0 ? <Empty message="You haven’t blocked anyone." /> : null}
      {people.length > 0 ? (
        <RowGroup>
          {people.map((person) => (
            <Row
              key={person.id}
              label={person.name}
              trailing={
                <Button
                  kind="secondary"
                  label="Unblock"
                  accessibilityLabel={`Unblock ${person.firstName}`}
                  onPress={() => void setBlocked(viewer, { id: person.id, firstName: person.firstName }, false)}
                  testID={`unblock-${person.id}`}
                />
              }
              testID="blocked-person"
            />
          ))}
        </RowGroup>
      ) : null}
    </Screen>
  );
}
