import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet, View } from "react-native";

import type { GiveFund } from "@/data/giving";
import { fundRecipientLine } from "@/shared/givingFunds";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { GiveMethod } from "./GiveMethod";

/** A fund: who it goes to, and its ways to pay once it is opened. */
export function GiveFundCard({
  fund,
  open,
  onToggle,
  onEdit,
  noMethods = "Members can't give to this fund until it has a payment method.",
}: {
  fund: GiveFund;
  open: boolean;
  onToggle: () => void;
  /** Edit fund under its methods, for whoever may edit it. */
  onEdit?: () => void;
  /** The line shown in place of payment methods when there are none. */
  noMethods?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const recipient = fundRecipientLine(fund.stewardNames, fund.role);
  return (
    <View style={[styles.card, open && styles.open]}>
      <Pressable
        testID={`give-fund-${fund.id}`}
        accessibilityRole="button"
        accessibilityLabel={[fund.name, fund.tag, recipient].filter(Boolean).join(", ")}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <AdaptiveRow style={styles.main}>
          <View style={styles.avatars}>
            {fund.stewards.map((steward, at) => (
              <View key={at} style={at > 0 && styles.overlap}>
                <Avatar initials={steward.initials} photo={steward.photo} />
              </View>
            ))}
          </View>
          <View style={styles.text}>
            <Text variant="heading">{fund.name}</Text>
            {fund.tag ? (
              <View style={styles.tag}>
                <Text variant="label">{fund.tag}</Text>
              </View>
            ) : null}
            <Text variant="callout" color={colors.muted}>
              {recipient}
            </Text>
          </View>
        </AdaptiveRow>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={16} tintColor={colors.muted} />
      </Pressable>
      {open ? (
        <View style={styles.body}>
          {fund.description ? (
            <Text variant="body" color={colors.muted}>
              {fund.description}
            </Text>
          ) : null}
          {fund.methods.length > 0 ? (
            fund.methods.map((method) => <GiveMethod key={method.method} resolved={method} fundName={fund.name} />)
          ) : (
            <Text variant="body" color={colors.muted}>
              {noMethods}
            </Text>
          )}
          {onEdit ? (
            <Button
              kind="plain"
              label="Edit fund"
              accessibilityLabel={`Edit ${fund.name}`}
              onPress={onEdit}
              style={styles.edit}
              testID={`give-edit-${fund.id}`}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.hairline,
      overflow: "hidden",
    },
    open: { borderColor: colors.clay },
    header: {
      minHeight: MIN_TARGET,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      padding: space.lg,
    },
    pressed: { backgroundColor: colors.panel },
    main: { ...adaptiveText, gap: space.md },
    avatars: { flexDirection: "row" },
    overlap: { marginLeft: -space.md },
    text: { ...adaptiveText, gap: space.xs },
    tag: {
      alignSelf: "flex-start",
      borderRadius: radius.pill,
      backgroundColor: colors.panel,
      paddingHorizontal: space.md,
      paddingVertical: 2,
    },
    body: { gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg },
    edit: { alignSelf: "flex-end" },
  }),
);
