import { StyleSheet, View } from "react-native";

import { keyGroups } from "@/data/messages/backup";
import { themedStyles } from "@/theme/themedStyles";
import { fonts, radius, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

/** The key in six groups of four, large and spaced, read out a character at a time by VoiceOver. */
export function KeyGroups({ messagesKey }: { messagesKey: string }) {
  const styles = useStyles();
  const groups = keyGroups(messagesKey);
  return (
    <View
      style={styles.box}
      accessible
      accessibilityLabel={`Your Messages key: ${groups.map((g) => g.split("").join(" ")).join(", ")}`}
      testID="messages-key"
    >
      {groups.map((group, at) => (
        <Text key={at} variant="title" style={styles.group} selectable>
          {group}
        </Text>
      ))}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    box: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      columnGap: space.lg,
      rowGap: space.sm,
      padding: space.lg,
      borderRadius: radius.md,
      backgroundColor: colors.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    group: { fontFamily: fonts.semibold, letterSpacing: 2, color: colors.espresso },
  }),
);
