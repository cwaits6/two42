import { Stack } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ReadError } from "@/data/backend";
import type { RoleChangesPage } from "@/data/roleChanges";
import { logError } from "@/log";
import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";

const ROUTE = "/profile/admin/role-changes";

/** The list from its first page on. Each new read of the first page mounts another, which starts again there. */
function Lines({ first }: { first: RoleChangesPage }) {
  const viewer = useViewer();
  const styles = useStyles();
  const colors = useColors();
  const [{ lines, next }, setShown] = useState(first);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // State lags a second tap made before the next render; the ref does not.
  const inFlight = useRef(false);

  async function more() {
    if (!next || inFlight.current) return;
    inFlight.current = true;
    setReading(true);
    setFailed(null);
    try {
      const page = await backend.roleChanges(viewer, next);
      setShown((shown) => ({ lines: [...shown.lines, ...page.lines], next: page.next }));
    } catch (error) {
      setFailed(error instanceof ReadError ? error.reference : logError("Role changes read failed", error, { route: ROUTE }));
    } finally {
      inFlight.current = false;
      setReading(false);
    }
  }

  if (lines.length === 0) return <Empty message="No role changes yet." />;
  return (
    <>
      <RowGroup>
        {lines.map((line) => (
          <View key={line.id} style={styles.line} accessible accessibilityLabel={`${line.text} ${line.detail}`} testID="role-change">
            <Text variant="body">{line.text}</Text>
            <Text variant="callout" color={colors.muted}>
              {line.detail}
            </Text>
          </View>
        ))}
      </RowGroup>
      {failed ? <Failed what="more role changes" reference={failed} onRetry={() => void more()} /> : null}
      {next && !failed ? (
        <Button kind="secondary" label="Show more" busy={reading} onPress={() => void more()} testID="role-changes-more" />
      ) : null}
    </>
  );
}

function Page() {
  const viewer = useViewer();
  const colors = useColors();
  const reads = useRef(0);
  const { state, reload, refresh, refreshing } = useLoad(
    async () => ({ page: await backend.roleChanges(viewer, null), read: (reads.current += 1) }),
    [viewer.userId],
    ROUTE,
  );
  return (
    <>
      <Stack.Screen options={{ title: "Role changes" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          Each time someone became or stopped being a leader, was given or lost a permission, or joined or left a prayer team.
        </Text>
        {state.status === "loading" ? <Loading label="Loading role changes" /> : null}
        {state.status === "failed" ? <Failed what="the role changes" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <Lines key={state.data.read} first={state.data.page} /> : null}
      </Screen>
    </>
  );
}

/** Who became or stopped being a leader, and whose permissions changed, as the web's Role changes lists them. */
export function RoleChanges() {
  return (
    <AdminOnly>
      <Page />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    line: {
      gap: space.xs,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
  }),
);
