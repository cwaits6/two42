import { StyleSheet, View } from "react-native";

import type { HiddenFund } from "@/data/giving";
import { formatFundDate, fundPaused, fundRecipientLine, fundStatus } from "@/shared/givingFunds";
import { PAYMENT_METHODS } from "@/shared/givingMethods";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/** The recipient line of a hidden fund, in the web's words. */
export function hiddenRecipient(fund: HiddenFund): string {
  if (fund.stewardName) return fundRecipientLine(fund.stewardName, fund.steward_role);
  return fund.steward_id ? "Goes to someone whose name you can't see" : "No one named to receive it";
}

/** The funds this person can edit that members do not see on Give. */
export function HiddenFunds({ funds, today, onOpen }: { funds: HiddenFund[]; today: string; onOpen: (fund: HiddenFund) => void }) {
  const colors = useColors();
  const styles = useStyles();
  if (funds.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text variant="heading">Hidden from members</Text>
      {funds.map((fund) => {
        const status = fundStatus(fund, today);
        const action = fundPaused(fund) ? "Review" : "Edit";
        return (
          <Card key={fund.id} style={styles.card} testID={`hidden-fund-${fund.id}`}>
            <AdaptiveRow style={styles.row}>
              <View style={[adaptiveText, styles.text]}>
                <View style={styles.titleLine}>
                  <Text variant="bodyStrong">{fund.name}</Text>
                  <View style={[styles.chip, status.live && styles.live]}>
                    <Text variant="label" color={status.live ? colors.clayText : colors.subtle}>
                      {status.text}
                    </Text>
                  </View>
                </View>
                <Text variant="callout" color={colors.muted}>
                  {hiddenRecipient(fund)}
                </Text>
                {fund.retire_on && status.live ? (
                  <Text variant="callout" color={colors.muted}>
                    {`Retires ${formatFundDate(fund.retire_on)}`}
                  </Text>
                ) : null}
                <Text variant="callout" color={colors.muted}>
                  {fund.methods.length > 0 ? fund.methods.map((key) => PAYMENT_METHODS[key].name).join(", ") : "No payment methods"}
                </Text>
              </View>
              <Button
                kind="secondary"
                label={action}
                accessibilityLabel={`${action} ${fund.name}`}
                onPress={() => onOpen(fund)}
                testID={`hidden-fund-open-${fund.id}`}
              />
            </AdaptiveRow>
          </Card>
        );
      })}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    section: { gap: space.md },
    card: { gap: space.sm },
    row: { gap: space.md },
    text: { gap: space.xs },
    titleLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    chip: { borderRadius: radius.pill, backgroundColor: colors.panel, paddingHorizontal: space.md, paddingVertical: 2 },
    live: { backgroundColor: colors.clayTint },
  }),
);
