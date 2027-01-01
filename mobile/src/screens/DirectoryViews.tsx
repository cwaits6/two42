import { Icon } from "@/ui/Icon";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";

import type { ScopeOption } from "@/shared/directoryScope";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

export type DirectoryView = "members" | "households" | "birthdays" | "anniversaries" | "groups";

const VIEWS: { value: DirectoryView; label: string }[] = [
  { value: "members", label: "Members" },
  { value: "households", label: "Households" },
  { value: "birthdays", label: "Birthdays" },
  { value: "anniversaries", label: "Anniversaries" },
  { value: "groups", label: "Groups" },
];

/**
 * The Directory's views as one row of pills that scrolls sideways, so five labels fit at any text size
 * without wrapping the list off the first screen. The chosen pill is kept in view.
 */
export function DirectoryViewSwitcher({ value, onChange }: { value: DirectoryView; onChange: (view: DirectoryView) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const scroller = useRef<ScrollViewInstance>(null);
  const [offsets, setOffsets] = useState<Partial<Record<DirectoryView, number>>>({});
  const offset = offsets[value];

  useEffect(() => {
    if (offset !== undefined) scroller.current?.scrollTo({ x: Math.max(0, offset - space.lg), animated: true });
  }, [offset]);

  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      contentContainerStyle={styles.pills}
    >
      {VIEWS.map((view) => {
        const chosen = view.value === value;
        return (
          <Pressable
            key={view.value}
            testID={`directory-view-${view.value}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: chosen }}
            onPress={() => onChange(view.value)}
            onLayout={(event) => {
              const x = event.nativeEvent.layout.x;
              setOffsets((known) => (known[view.value] === x ? known : { ...known, [view.value]: x }));
            }}
            style={[styles.pill, chosen && styles.chosen]}
          >
            <Text variant="label" color={chosen ? colors.onEspresso : colors.subtle}>
              {view.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** "Show people from": the chosen option, opening the list of the others in place. */
export function ScopeChooser({
  options,
  value,
  onChange,
}: {
  options: ScopeOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value) ?? options[0];
  return (
    <RowGroup>
      <Pressable
        testID="directory-scope"
        accessibilityRole="button"
        accessibilityLabel={`Show people from, ${current?.label ?? ""}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((shown) => !shown)}
        style={({ pressed }) => [styles.scope, pressed && styles.pressed]}
      >
        <View style={styles.grow}>
          <Text variant="caption" color={colors.muted}>
            Show people from
          </Text>
          <Text variant="bodyStrong" color={colors.clayText}>
            {current?.label}
          </Text>
        </View>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={14} tintColor={colors.muted} />
      </Pressable>
      {open
        ? options.map((option) => (
            <Row
              key={option.value}
              label={option.label}
              selected={option.value === value}
              trailing={
                option.value === value ? <Icon name="check" size={16} tintColor={colors.clayText} /> : undefined
              }
              onPress={() => {
                setOpen(false);
                onChange(option.value);
              }}
            />
          ))
        : null}
    </RowGroup>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    pills: { gap: space.sm, paddingVertical: space.xs },
    pill: {
      minHeight: MIN_TARGET,
      paddingHorizontal: space.lg,
      justifyContent: "center",
      borderRadius: radius.pill,
      backgroundColor: colors.sunken,
    },
    chosen: { backgroundColor: colors.espresso },
    scope: {
      minHeight: MIN_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    grow: { flex: 1, gap: 2 },
    pressed: { backgroundColor: colors.panel },
  }),
);
