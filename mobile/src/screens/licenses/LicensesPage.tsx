import { memo } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";

import { type Notice, type Notices, noticesFor } from "@/licenses/notices";
import { openWeb } from "@/shared/openWeb";
import { MIN_TARGET, READABLE_WIDTH, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { KeyboardSpace } from "@/ui/KeyboardSpace";
import { Text } from "@/ui/Text";

type Row =
  | { kind: "two42" }
  | { kind: "paragraph"; key: string; text: string }
  | { kind: "section" }
  | { kind: "entry"; entry: Notice };

/**
 * The page's rows: two42's own license, its link and each paragraph of its
 * texts, then every package the app includes. Two42's paragraphs are rows of
 * their own so the AGPL, hundreds of lines, is drawn only as it scrolls in.
 */
export function rows(notices: Notices): Row[] {
  const own: Row[] = notices.two42.texts.flatMap((index) =>
    paragraphs(notices.texts[index]).map((text, i) => ({ kind: "paragraph" as const, key: `${index}:${i}`, text })),
  );
  const entries: Row[] = noticesFor(notices).map((entry) => ({ kind: "entry" as const, entry }));
  return [{ kind: "two42" }, ...own, { kind: "section" }, ...entries];
}

function rowKey(row: Row): string {
  if (row.kind === "paragraph") return `p:${row.key}`;
  if (row.kind === "entry") return `${row.entry.kind}:${row.entry.name}@${row.entry.version}`;
  return row.kind;
}

/**
 * One long page: two42's own license and a link to its source, then every
 * open source package the app includes, each with its full notice. A list,
 * not a scroll view, because there are hundreds of notices.
 */
export function LicensesPage({ notices }: { notices: Notices }) {
  const colors = useColors();
  return (
    <KeyboardSpace>
      <FlatList
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        data={rows(notices)}
        keyExtractor={rowKey}
        renderItem={({ item }) => {
          switch (item.kind) {
            case "two42":
              return <Two42 two42={notices.two42} />;
            case "paragraph":
              return (
                <Text variant="caption" color={colors.subtle} selectable style={styles.paragraph}>
                  {item.text}
                </Text>
              );
            case "section":
              return (
                <Text variant="heading" style={styles.section}>
                  Open source software in this app
                </Text>
              );
            case "entry":
              return <Entry entry={item.entry} text={notices.texts[item.entry.text]} />;
          }
        }}
        initialNumToRender={12}
        windowSize={7}
        testID="licenses-list"
      />
    </KeyboardSpace>
  );
}

function Two42({ two42 }: { two42: Notices["two42"] }) {
  const colors = useColors();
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
    </View>
  );
}

const Entry = memo(function Entry({ entry, text }: { entry: Notice; text: string }) {
  const colors = useColors();
  return (
    <View style={styles.block}>
      <Text variant="bodyStrong">{entry.version ? `${entry.name} ${entry.version}` : entry.name}</Text>
      <Text variant="callout">{entry.license}</Text>
      <Text variant="callout" color={colors.subtle}>
        {entry.copyright}
      </Text>
      <NoticeText text={text} />
    </View>
  );
});

/**
 * A notice's words as written, a paragraph at a time. The files wrap at about
 * 80 columns; kept, those breaks leave ragged half-lines on a phone.
 */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

function NoticeText({ text }: { text: string }) {
  const colors = useColors();
  return (
    <View style={styles.notice}>
      {paragraphs(text).map((paragraph, i) => (
        <Text key={i} variant="caption" color={colors.subtle} selectable>
          {paragraph}
        </Text>
      ))}
    </View>
  );
}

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
  paragraph: { paddingBottom: space.sm },
  notice: { gap: space.sm },
  link: { minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" },
  section: { marginTop: space.lg, paddingBottom: space.xl },
});
