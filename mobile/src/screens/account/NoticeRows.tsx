import { StyleSheet, Switch, View } from "react-native";

import { curly } from "@/screens/calendar/curly";
import {
  ANNOUNCEMENT_NOTICES,
  EVENT_NOTICES,
  EVENT_NOTICES_HELP,
  FAMILY_NOTICES,
  SERVING_NOTICES,
  SERVING_NOTICES_HEADING,
  switchName,
  type NoticeChoice,
  type NoticeChoices,
  type NoticeRow,
} from "@/shared/notificationChoices";
import { colors, MIN_TARGET, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

const DETAILS: Record<string, string> = {
  Announcements: "When one of your groups posts an announcement",
};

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
  const control = (
    row: NoticeRow,
    channel: "Push" | "Email",
    choice: NoticeChoice | undefined,
  ) => (
    <View style={styles.column}>
      {choice ? (
        <Switch
          value={choices?.[choice] ?? false}
          onValueChange={(value) => onChange(choice, value)}
          disabled={disabled || !choices}
          trackColor={{ true: colors.clay }}
          accessibilityLabel={switchName(row, channel)}
          testID={`notice-${choice}`}
        />
      ) : null}
    </View>
  );
  const rows = (notices: readonly NoticeRow[]) =>
    notices.map((row) => {
      const detail = row.help ?? DETAILS[row.label];
      return (
        <View key={row.label} style={styles.row}>
          <View style={styles.text}>
            <Text variant="bodyStrong">{row.label}</Text>
            {detail ? (
              <Text variant="caption" color={colors.muted}>
                {curly(detail)}
              </Text>
            ) : null}
          </View>
          {control(row, "Push", row.push)}
          {control(row, "Email", row.email)}
        </View>
      );
    });
  const heading = (title: string) => (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text variant="heading">{title}</Text>
      </View>
      {["Push", "Email"].map((column) => (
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
      {rows(FAMILY_NOTICES)}
    </View>
  );
}

const styles = StyleSheet.create({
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
  gap: { height: space.sm },
  rule: {
    height: 1,
    marginVertical: space.md,
    backgroundColor: colors.hairline,
  },
});
