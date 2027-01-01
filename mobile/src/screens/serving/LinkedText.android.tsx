import { Pressable, StyleSheet, View } from "react-native";

import { webLinks } from "@/shared/webLinks";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

/**
 * Plain text with each web address in it as a link. A link inside a line can be no taller than the line,
 * which is under Android's touch target, so each one has a line of its own.
 */
export function LinkedText({ text, onOpen }: { text: string; onOpen: (address: { text: string; href: string }) => void }) {
  const colors = useColors();
  const parts = webLinks(text);
  /** What closes the sentence right after an address, which stays beside it. */
  const closing = (at: number) => (parts[at]?.href === null ? (/^[^\s\p{L}\p{N}]+/u.exec(parts[at].text)?.[0] ?? "") : "");
  return (
    <View>
      {parts.map(({ text: part, href }, i) => {
        if (href)
          return (
            <Pressable key={i} accessibilityRole="link" accessibilityLabel={part} onPress={() => onOpen({ text: part, href })} style={styles.link}>
              <Text variant="body">
                <Text variant="body" color={colors.clayText} style={styles.underline}>
                  {part}
                </Text>
                {closing(i + 1)}
              </Text>
            </Pressable>
          );
        const words = (i > 0 ? part.slice(closing(i).length) : part).trim();
        return words ? (
          <Text key={i} variant="body">
            {words}
          </Text>
        ) : null;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: MIN_TARGET, minWidth: MIN_TARGET, alignSelf: "flex-start", justifyContent: "center" },
  underline: { textDecorationLine: "underline" },
});
