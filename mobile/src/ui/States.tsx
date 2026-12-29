import { useEffect } from "react";
import { StyleSheet, View } from "react-native";

import { measure } from "@/shared/measure";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Button } from "./Button";
import { Card } from "./Card";
import { Text } from "./Text";

/** A skeleton of a list, so loading never looks like an empty or failed page. */
export function Loading({ rows = 3, label }: { rows?: number; label: string }) {
  const styles = useStyles();
  useEffect(() => measure.firstLoad(label), [label]);
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.stack}>
      {Array.from({ length: rows }, (_, i) => (
        <Card key={i} style={styles.skeletonCard}>
          <View style={[styles.bar, { width: "40%" }]} />
          <View style={[styles.bar, { width: "85%", height: 18 }]} />
          <View style={[styles.bar, { width: "65%" }]} />
        </Card>
      ))}
    </View>
  );
}

export function Empty({ message, action }: { message: string; action?: { label: string; onPress: () => void } }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card style={styles.center}>
      <Text variant="body" color={colors.muted} style={styles.centerText}>
        {message}
      </Text>
      {action ? <Button kind="secondary" label={action.label} onPress={action.onPress} /> : null}
    </Card>
  );
}

/** "Couldn't load …" with Try again and the reference the failure was logged under. */
export function Failed({ what, reference, onRetry }: { what: string; reference: string; onRetry: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card style={[styles.center, styles.failed]}>
      <Text variant="bodyStrong" color={colors.danger} style={styles.centerText}>
        {`Couldn’t load ${what}.`}
      </Text>
      <Button kind="secondary" label="Try again" onPress={onRetry} />
      <Text variant="caption" color={colors.muted} selectable>
        {`Reference: ${reference}`}
      </Text>
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: { gap: space.md },
    skeletonCard: { gap: space.md },
    bar: { height: 14, borderRadius: radius.sm / 2, backgroundColor: colors.sunken },
    center: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
    centerText: { textAlign: "center" },
    failed: { borderColor: colors.dangerTint },
  }),
);
