import { showActionSheet } from "@/ui/actionSheet";
import DatePicker from "@/ui/DatePicker";
import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

export type MenuItem = {
  label: string;
  run: () => void;
  destructive?: boolean;
  /** Whether this is the value in force, on a menu that sets one. An action leaves it out. */
  selected?: boolean;
};

/** A native menu of an item's actions, or of the values to set, with Cancel last. */
export function openMenu(title: string | undefined, items: MenuItem[]) {
  if (items.length === 0) return;
  const setsValue = items.some((i) => i.selected !== undefined);
  const destructive = items.findIndex((i) => i.destructive);
  showActionSheet(
    {
      title,
      options: [...items.map((i) => i.label), "Cancel"],
      cancelButtonIndex: items.length,
      destructiveButtonIndex: destructive >= 0 ? destructive : undefined,
      ...(setsValue && { selectedIndex: items.findIndex((i) => i.selected) }),
    },
    (chosen) => items[chosen]?.run(),
  );
}

/** The `…` button on a row, which opens the same menu as pressing the row. */
export function MoreButton({
  label,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.more, pressed && styles.pressed, disabled && styles.disabled]}
      testID={testID}
    >
      <Icon name="more" size={20} tintColor={colors.clayText} />
    </Pressable>
  );
}

/** A warning the leader should act on, set apart in the danger tint. */
export function Warning({ children }: { children: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.warning} accessibilityRole="alert">
      <Text color={colors.espresso}>{children}</Text>
    </View>
  );
}

const day = (value: string) => new Date(`${value}T12:00:00Z`);

/**
 * A calendar day, "YYYY-MM-DD", in the native date picker. The picker works in
 * UTC at noon, so the day it shows is the day stored whatever the phone's zone.
 * An empty day shows a button that starts the picker on `start`.
 */
export function DayField({
  label,
  value,
  start,
  error,
  disabled,
  onChange,
  testID,
}: {
  label: string;
  value: string;
  start: string;
  error?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <AdaptiveRow style={styles.picker} wrap>
        <Text variant="bodyStrong" style={adaptiveText}>
          {label}
        </Text>
        {value ? (
          <DatePicker
            testID={testID}
            accessibilityLabel={label}
            value={day(value)}
            mode="date"
            display="compact"
            timeZoneName="UTC"
            disabled={disabled}
            onValueChange={(_e, picked) => onChange(picked.toISOString().slice(0, 10))}
          />
        ) : (
          <Button
            kind="secondary"
            label="Choose a date"
            accessibilityLabel={`Choose ${label.replace(/ \*$/, "").toLowerCase()}`}
            disabled={disabled}
            onPress={() => onChange(start)}
            testID={testID}
          />
        )}
      </AdaptiveRow>
      {error ? (
        <Text variant="caption" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** A time of day, "HH:mm", in the native picker; like DayField it works in UTC so the time shown is the one stored. */
export function TimeField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const styles = useStyles();
  return (
    <AdaptiveRow style={styles.picker} wrap>
      <Text variant="bodyStrong" style={adaptiveText}>
        {label}
      </Text>
      <DatePicker
        accessibilityLabel={label}
        value={new Date(`2000-01-01T${value || "18:00"}:00Z`)}
        mode="time"
        display="compact"
        timeZoneName="UTC"
        disabled={disabled}
        onValueChange={(_e, picked) => onChange(picked.toISOString().slice(11, 16))}
      />
    </AdaptiveRow>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center", marginRight: -space.sm },
    pressed: { opacity: 0.6 },
    disabled: { opacity: 0.4 },
    warning: {
      borderRadius: radius.sm,
      padding: space.md,
      borderWidth: 1,
      borderColor: colors.danger,
      backgroundColor: colors.dangerTint,
    },
    field: { gap: space.xs },
    picker: { alignItems: "center", gap: space.md, minHeight: MIN_TARGET },
  }),
);
