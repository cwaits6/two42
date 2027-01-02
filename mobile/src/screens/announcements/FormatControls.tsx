import type { Ref } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View, type TextInputInstance } from "react-native";

import type { FormattedBlock } from "@/shared/announcementFormat";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { useStacked } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Icon, type IconName } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import type { BlockKind } from "./contentDocument";

/** The website editor's names for its kinds of block, in its order. */
const KINDS: { name: string; kind: BlockKind }[] = [
  { name: "Paragraph", kind: { type: "paragraph" } },
  { name: "Heading 2", kind: { type: "heading", level: 2 } },
  { name: "Heading 3", kind: { type: "heading", level: 3 } },
  { name: "Bullet List", kind: { type: "bulletListItem" } },
  { name: "Numbered List", kind: { type: "numberedListItem" } },
  { name: "Quote", kind: { type: "quote" } },
];

export function kindName(block: FormattedBlock): string {
  const same = ({ kind }: (typeof KINDS)[number]) =>
    kind.type === block.type && (kind.type !== "heading" || kind.level === (block.level ?? 2));
  return KINDS.find(same)!.name;
}

export type FormatControl = {
  name: string;
  icon: IconName;
  /** For a style that is on or off at the cursor. */
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/** A tap on a gap or on a control that is off stays in the bar: the page would close the keyboard for it. */
const keepsTaps = () => true;

// The page's, the card's and the content box's padding on both sides.
const AROUND = 2 * (space.lg + space.lg + space.md);

/** The bar under the block being edited. Its buttons keep their places whatever the cursor is on. */
export function FormatControls({
  block,
  controls,
  disabled,
  onKind,
  onKindClosed,
}: {
  block: FormattedBlock;
  controls: FormatControl[];
  disabled: boolean;
  onKind: (kind: BlockKind) => void;
  onKindClosed: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const stacked = useStacked();
  const { width } = useWindowDimensions();
  const columns = stacked || width - AROUND < controls.length * MIN_TARGET + (controls.length - 1) * space.xs ? 3 : controls.length;
  const rows: FormatControl[][] = [];
  for (let i = 0; i < controls.length; i += columns) rows.push(controls.slice(i, i + columns));

  const chooseKind = () =>
    showActionSheet({ options: [...KINDS.map(({ name }) => name), "Cancel"], cancelButtonIndex: KINDS.length }, (chosen) => {
      const picked = KINDS[chosen];
      if (picked) onKind(picked.kind);
      else onKindClosed();
    });

  return (
    <View style={styles.bar} onStartShouldSetResponder={keepsTaps} testID="format-controls">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={kindName(block)}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={chooseKind}
        style={({ pressed }) => [styles.kind, pressed && styles.pressed, disabled && styles.disabled]}
        testID="format-kind"
      >
        <Text variant="label" color={colors.clayText} style={styles.kindName}>
          {kindName(block)}
        </Text>
        <Icon name="chevronDown" size={16} tintColor={colors.clayText} />
      </Pressable>
      {rows.map((row) => (
        <View key={row[0].icon} style={styles.row}>
          {row.map((control) => {
            const off = disabled || !!control.disabled;
            return (
              <Pressable
                key={control.icon}
                accessibilityRole="button"
                accessibilityLabel={control.name}
                accessibilityState={{ disabled: off, ...(control.selected !== undefined && { selected: control.selected }) }}
                disabled={off}
                onPress={control.onPress}
                style={({ pressed }) => [
                  styles.control,
                  control.selected && styles.selected,
                  pressed && styles.pressed,
                  off && styles.disabled,
                ]}
              >
                <Icon name={control.icon} size={stacked ? 30 : 22} tintColor={colors.clayText} />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** Takes the bar's place while a link's address is entered. */
export function LinkPanel({
  inputRef,
  action,
  address,
  error,
  disabled,
  onChange,
  onConfirm,
  onCancel,
}: {
  inputRef: Ref<TextInputInstance>;
  action: "Create link" | "Edit link";
  address: string;
  error: string | null;
  disabled: boolean;
  onChange: (address: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.bar} onStartShouldSetResponder={keepsTaps} testID="link-panel">
      <Field
        ref={inputRef}
        label="Link address"
        value={address}
        onChangeText={onChange}
        onSubmitEditing={onConfirm}
        submitBehavior="submit"
        accessibilityHint={error ?? undefined}
        style={error ? { borderColor: colors.danger } : undefined}
        editable={!disabled}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        testID="link-address"
      />
      {error ? (
        <Text variant="caption" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}
      <Button kind="secondary" label={action} disabled={disabled} onPress={onConfirm} testID="link-confirm" />
      <Button kind="plain" label="Cancel" disabled={disabled} onPress={onCancel} testID="link-cancel" />
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    bar: {
      gap: space.sm,
      marginVertical: space.sm,
      paddingTop: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    kind: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.sm,
      minHeight: MIN_TARGET,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.card,
    },
    kindName: { flexShrink: 1 },
    row: { flexDirection: "row", gap: space.xs },
    control: {
      flex: 1,
      minHeight: MIN_TARGET,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: "transparent",
    },
    // A border as well as a tint, so color is not the only sign.
    selected: { backgroundColor: colors.clayTint, borderColor: colors.clayText },
    pressed: { opacity: 0.7 },
    disabled: { opacity: Platform.OS === "android" ? 0.38 : 0.35 },
  }),
);
