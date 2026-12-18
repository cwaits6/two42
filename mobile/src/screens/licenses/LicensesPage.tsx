import { memo } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";

import { type Notice, type Notices, noticesFor } from "@/licenses/notices";
import { openWeb } from "@/shared/openWeb";
import { colors, MIN_TARGET, READABLE_WIDTH, space } from "@/theme/tokens";
import { pageStyles } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/**
 * One long page: two42's own license and a link to its source, then every
 * open source package the app includes, each with its full notice. A list,
 * not a scroll view, because there are hundreds of notices.
 */
export function LicensesPage({ notices }: { notices: Notices }) {
  const entries = noticesFor(notices);
  return (
    <FlatList
      style={pageStyles.page}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      data={entries}
      keyExtractor={(entry) => `${entry.kind}:${entry.name}@${entry.version}`}
      ListHeaderComponent={<Two42 notices={notices} />}
      renderItem={({ item }) => <Entry entry={item} text={notices.texts[item.text]} />}
      initialNumToRender={8}
      windowSize={7}
      testID="licenses-list"
    />
  );
}

function Two42({ notices }: { notices: Notices }) {
  const { two42 } = notices;
  return (
    <View style={styles.block}>
      <Text variant="title">{two42.name}</Text>
      <Text variant="body" color={colors.subtle}>
        {two42.license}
      </Text>
      <Pressable
        accessibilityRole="link"
        onPress={() => void openWeb(two42.source)}
        style={({ pressed }) => [styles.link, pressed && { opacity: 0.7 }]}
        testID="licenses-source"
      >
        <Text variant="bodyStrong" color={colors.clayText}>
          See the source code
        </Text>
      </Pressable>
      {two42.texts.map((index) => (
        <Text key={index} variant="caption" color={colors.subtle} selectable>
          {notices.texts[index]}
        </Text>
      ))}
      <Text variant="heading" style={styles.section}>
        Open source software in this app
      </Text>
    </View>
  );
}

const Entry = memo(function Entry({ entry, text }: { entry: Notice; text: string }) {
  return (
    <View style={styles.block}>
      <Text variant="bodyStrong">{entry.version ? `${entry.name} ${entry.version}` : entry.name}</Text>
      <Text variant="callout">{entry.license}</Text>
      <Text variant="callout" color={colors.subtle}>
        {entry.copyright}
      </Text>
      <Text variant="caption" color={colors.subtle} selectable>
        {text}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xxl * 2,
    width: "100%",
    maxWidth: READABLE_WIDTH,
    alignSelf: "center",
  },
  block: { gap: space.sm, paddingBottom: space.xl },
  link: { minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" },
  section: { marginTop: space.md },
});
