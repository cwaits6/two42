import type { Announcement } from "@/data/types";
import { announcementPreview } from "@/shared/announcementText";
import { shortDate } from "@/shared/format";
import { useColors } from "@/theme/useColors";
import { PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

export function AnnouncementCard({
  announcement,
  zone,
  onPress,
  selected,
  groupName,
}: {
  announcement: Announcement;
  zone: string;
  onPress: () => void;
  selected?: boolean;
  /** Names the group when the list mixes groups. */
  groupName?: string;
}) {
  const colors = useColors();
  const date = shortDate(announcement.published_at ?? announcement.created_at, zone);
  return (
    <PressableCard onPress={onPress} selected={selected} accessibilityHint="Opens the announcement">
      <Text variant="eyebrow" color={colors.marigoldText}>
        {(groupName ? `${groupName} · ${date}` : date).toUpperCase()}
      </Text>
      <Text variant="heading">{announcement.title}</Text>
      <Text variant="callout" color={colors.subtle} numberOfLines={3}>
        {announcementPreview(announcement.content)}
      </Text>
    </PressableCard>
  );
}
