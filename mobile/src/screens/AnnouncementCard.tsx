import type { Announcement } from "@/data/types";
import { announcementPreview } from "@/shared/announcementText";
import { shortDate } from "@/shared/format";
import { colors } from "@/theme/tokens";
import { PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

export function AnnouncementCard({
  announcement,
  zone,
  onPress,
  selected,
}: {
  announcement: Announcement;
  zone: string;
  onPress: () => void;
  selected?: boolean;
}) {
  return (
    <PressableCard onPress={onPress} selected={selected} accessibilityHint="Opens the announcement">
      <Text variant="eyebrow" color={colors.marigoldText}>
        {shortDate(announcement.published_at ?? announcement.created_at, zone).toUpperCase()}
      </Text>
      <Text variant="heading">{announcement.title}</Text>
      <Text variant="callout" color={colors.subtle} numberOfLines={3}>
        {announcementPreview(announcement.content)}
      </Text>
    </PressableCard>
  );
}
