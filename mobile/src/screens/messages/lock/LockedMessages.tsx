import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";

import type { Viewer } from "@/data/types";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Icon } from "@/ui/Icon";
import { Screen } from "@/ui/Screen";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { LOCK_COPY as COPY } from "./copy";
import { useMessagesLock } from "./useMessagesLock";

/**
 * Shows its children once the person's messages are open on this phone. While they are locked, nothing
 * under it is mounted, so nothing sets this phone up a second time. `title` is for a page whose own title
 * is in its children.
 */
export function WhenUnlocked({ viewer, title, children }: { viewer: Viewer; title?: string; children: ReactNode }) {
  const lock = useMessagesLock(viewer);
  if (lock.state === "open") return <>{children}</>;
  return (
    <>
      {title !== undefined ? <Stack.Screen options={{ title }} /> : null}
      <Screen>
        {lock.state === "checking" ? (
          <Loading label="Loading your messages" />
        ) : (
          <Card style={styles.card} testID="messages-locked">
            <Icon name="lock" size={28} tintColor={colors.muted} />
            <Text variant="bodyStrong" style={styles.center}>
              {COPY.locked}
            </Text>
            <Button kind="secondary" label={COPY.tryAgain} busy={lock.trying} onPress={lock.tryAgain} testID="messages-unlock" />
          </Card>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
  center: { textAlign: "center" },
});
