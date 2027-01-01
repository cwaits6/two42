import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";
import { webLinks } from "@/shared/webLinks";

/** Plain text with each web address in it as a link. */
export function LinkedText({ text, onOpen }: { text: string; onOpen: (address: { text: string; href: string }) => void }) {
  const colors = useColors();
  return (
    <Text variant="body">
      {webLinks(text).map(({ text: part, href }, i) =>
        href ? (
          <Text key={i} variant="body" color={colors.clayText} accessibilityRole="link" onPress={() => onOpen({ text: part, href })} style={{ textDecorationLine: "underline" }}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}
