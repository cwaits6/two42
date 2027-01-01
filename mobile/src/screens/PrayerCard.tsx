import { StyleSheet, View } from "react-native";

import type { PrayerWallRow } from "@/data/types";
import { initials } from "@/shared/names";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

export function PrayerCard({
  request,
  zone,
  onPress,
  onTogglePraying,
  busy,
  selected,
  comments,
}: {
  request: PrayerWallRow;
  zone: string;
  onPress: () => void;
  onTogglePraying: () => void;
  busy?: boolean;
  selected?: boolean;
  /** How many comments the viewer can read; left out where comments aren't loaded. */
  comments?: number;
}) {
  const colors = useColors();
  const author = prayerAuthorLabel(request);
  const named = !request.is_anonymous && (request.first_name || request.last_name);
  return (
    <PressableCard onPress={onPress} selected={selected} accessibilityHint="Opens the request">
      <AdaptiveRow style={styles.head}>
        <Avatar initials={named ? initials(request) : "?"} size={36} photo={named ? request.avatar_url : null} />
        <Text variant="bodyStrong" style={styles.author}>
          {request.mine ? `${author} (you)` : author}
        </Text>
        <Text variant="caption" color={colors.muted}>
          {timeAgo(request.created_at, zone)}
        </Text>
      </AdaptiveRow>
      {request.is_answered ? (
        <Text variant="eyebrow" color={colors.success}>
          ANSWERED
        </Text>
      ) : null}
      {request.audience === "prayer_team" ? (
        <Text variant="eyebrow" color={colors.muted}>
          PRAYER TEAM
        </Text>
      ) : null}
      <Text variant="body" numberOfLines={6}>
        {request.body}
      </Text>
      <View style={styles.foot}>
        <Button
          kind={request.i_am_praying ? "primary" : "secondary"}
          label={request.i_am_praying ? "You’re praying" : "I’m praying"}
          busy={busy}
          onPress={onTogglePraying}
        />
        <Text variant="callout" color={colors.muted}>
          {`${request.praying_count} praying`}
        </Text>
        {comments ? (
          <Text variant="callout" color={colors.muted}>
            {comments === 1 ? "1 comment" : `${comments} comments`}
          </Text>
        ) : null}
      </View>
    </PressableCard>
  );
}

const styles = StyleSheet.create({
  head: { gap: space.sm },
  author: adaptiveText,
  foot: { flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap" },
});
