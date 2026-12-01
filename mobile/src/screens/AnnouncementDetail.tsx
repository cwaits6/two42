import { StyleSheet, View } from "react-native";

import type { Announcement } from "@/data/types";
import { announcementParagraphs } from "@/shared/announcementText";
import { formatInZone } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

export function AnnouncementBody({ announcement, zone }: { announcement: Announcement; zone: string }) {
  const date = formatInZone(announcement.published_at ?? announcement.created_at, zone, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return (
    <View style={styles.body}>
      <Text variant="eyebrow" color={colors.marigoldText}>
        {date.toUpperCase()}
      </Text>
      <Text variant="title">{announcement.title}</Text>
      {announcementParagraphs(announcement.content).map((paragraph, i) => (
        <Text
          key={i}
          variant={paragraph.kind === "heading" ? "heading" : "body"}
          color={paragraph.kind === "quote" ? colors.subtle : colors.espresso}
          style={paragraph.kind === "quote" ? styles.quote : undefined}
        >
          {paragraph.kind === "bullet" ? `•  ${paragraph.text}` : paragraph.text}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.clayTint, paddingLeft: space.md },
});
