import { StyleSheet, View } from "react-native";

import { isSafeLink, numberOf, readContent, shownBlocks } from "@/shared/announcementFormat";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

import { blockTextStyle, FormattedText, indentOf, markerOf } from "./FormattedText";
import { openLink } from "./openLink";

const linkPress = (href: string, words: string) => (isSafeLink(href) ? () => void openLink(href, words) : null);

/** An announcement's content as its readers see it. */
export function FormattedContent({ content }: { content: string | null | undefined }) {
  const colors = useColors();
  const blocks = shownBlocks(readContent(content));
  const numbers = numberOf(blocks);
  return blocks.map((block, i) => {
    const marker = markerOf(block, numbers[i]);
    const look = blockTextStyle(block, colors);
    return (
      <View
        key={i}
        style={[
          styles.block,
          { marginLeft: indentOf(block) },
          block.type === "quote" && [styles.quote, { borderLeftColor: colors.clay }],
        ]}
      >
        {marker ? (
          <Text color={look.color} style={styles.marker}>
            {marker}
          </Text>
        ) : null}
        <Text variant={block.type === "heading" ? "heading" : "body"} color={look.color} style={[look, styles.words]}>
          <FormattedText block={block} linkPress={linkPress} />
        </Text>
      </View>
    );
  });
}

const styles = StyleSheet.create({
  block: { flexDirection: "row", gap: space.sm },
  quote: { borderLeftWidth: 3, paddingLeft: space.md },
  marker: { minWidth: 16, flexShrink: 0 },
  words: { flex: 1 },
});
