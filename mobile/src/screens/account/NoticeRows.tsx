import { Platform, StyleSheet, Switch, useWindowDimensions, View } from "react-native";

import { curly } from "@/screens/calendar/curly";
import {
  ANNOUNCEMENT_NOTICES,
  EVENT_NOTICES,
  EVENT_NOTICES_HELP,
  SERVING_NOTICES,
  SERVING_NOTICES_HEADING,
  switchName,
  type NoticeChoice,
  type NoticeChoices,
  type NoticeRow,
} from "@/shared/notificationChoices";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useStacked } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

const DETAILS: Record<string, string> = {
  Announcements: "When one of your groups posts an announcement",
};

/** What the page, its card and the two columns of switches take of the window's width. */
const BESIDE_WORDS = 208;
/** "cancellations", at the default text size. */
const WIDEST_WORD = 126;

/** The web Settings page's rows, each with a Push and an Email switch where the notice goes that way. */
export function NoticeRows({
  choices,
  disabled,
  onChange,
}: {
  /** Null when they couldn't be read: the rows show, and nothing can be changed. */
  choices: NoticeChoices | null;
  disabled: boolean;
  onChange: (choice: NoticeChoice, value: boolean) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const android = Platform.OS === "android";
  const { width, fontScale } = useWindowDimensions();
  const stacked = useStacked();
  // Where the two columns leave a whole word no room on an Android phone, each row's switches go under its words.
  const under = android && (stacked || width - BESIDE_WORDS < WIDEST_WORD * fontScale);
  const locked = disabled || !choices;
  const toggle = (row: NoticeRow, channel: "Push" | "Email", choice: NoticeChoice) => (
        <Switch
          value={choices?.[choice] ?? false}
          onValueChange={(value) => onChange(choice, value)}
          disabled={locked}
          style={android && [styles.target, locked && styles.locked]}
          trackColor={{ true: colors.clay }}
          // Android's own thumb is teal when on; iPhone's is already white.
          thumbColor={android ? colors.white : undefined}
          accessibilityLabel={switchName(row, channel)}
          testID={`notice-${choice}`}
        />
  );
  const control = (row: NoticeRow, channel: "Push" | "Email", choice: NoticeChoice | undefined) => (
    <View style={styles.column}>{choice ? toggle(row, channel, choice) : null}</View>
  );
  const named = (row: NoticeRow, channel: "Push" | "Email", choice: NoticeChoice | undefined) =>
    choice ? (
      <View style={styles.named}>
        {/* The switch's own name says its column. */}
        <Text variant="body" importantForAccessibility="no">
          {channel}
        </Text>
        {toggle(row, channel, choice)}
      </View>
    ) : null;
  const rows = (notices: readonly NoticeRow[]) =>
    notices.map((row) => {
      const detail = row.help ?? DETAILS[row.label];
      return (
        <View key={row.label} style={under ? styles.under : styles.row}>
          <View style={under ? styles.words : styles.text}>
            <Text variant="bodyStrong">{row.label}</Text>
            {detail ? (
              <Text variant="caption" color={colors.muted}>
                {curly(detail)}
              </Text>
            ) : null}
          </View>
          {under ? (
            <View style={styles.switches}>
              {named(row, "Push", row.push)}
              {named(row, "Email", row.email)}
            </View>
          ) : (
            <>
              {control(row, "Push", row.push)}
              {control(row, "Email", row.email)}
            </>
          )}
        </View>
      );
    });
  const heading = (title: string) => (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text variant="heading">{title}</Text>
      </View>
      {(under ? [] : ["Push", "Email"]).map((column) => (
        // Each switch's own name says its column.
        <View
          key={column}
          style={styles.column}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text variant="bodyStrong">{column}</Text>
        </View>
      ))}
    </View>
  );
  return (
    <View style={styles.table}>
      <Text variant="callout" color={colors.subtle}>
        {curly(EVENT_NOTICES_HELP)}
      </Text>
      {heading("Events")}
      {rows(EVENT_NOTICES)}
      <View style={styles.gap} />
      {heading(SERVING_NOTICES_HEADING)}
      {rows(SERVING_NOTICES)}
      <View style={styles.rule} />
      {rows(ANNOUNCEMENT_NOTICES)}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    table: { gap: space.sm },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minHeight: MIN_TARGET,
    },
    text: { flex: 1, gap: 2 },
    column: {
      minWidth: 68,
      alignItems: "center",
      justifyContent: "center",
      minHeight: MIN_TARGET,
    },
    words: { gap: 2 },
    under: { gap: space.xs, paddingVertical: space.sm },
    switches: { flexDirection: "row", flexWrap: "wrap", columnGap: space.xl },
    named: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: MIN_TARGET },
    // As `SwitchRow`: Android draws the switch smaller than a touch target, and the colors set on it replace a disabled one's grey.
    target: { minWidth: MIN_TARGET, minHeight: MIN_TARGET },
    locked: { opacity: 0.5 },
    gap: { height: space.sm },
    rule: {
      height: 1,
      marginVertical: space.md,
      backgroundColor: colors.hairline,
    },
  }),
);
