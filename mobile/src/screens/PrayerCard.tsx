import { StyleSheet, View } from "react-native";

import type { PrayerWallRow } from "@/data/types";
import { initials } from "@/shared/names";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { colors, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

export const ENCRYPTED_NOTE = "Open two42 on the web to read this request.";

export function PrayerCard({
  request,
  zone,
  onPress,
  onTogglePraying,
  busy,
  selected,
}: {
  request: PrayerWallRow;
  zone: string;
  onPress: () => void;
  onTogglePraying: () => void;
  busy?: boolean;
  selected?: boolean;
}) {
  const author = prayerAuthorLabel(request);
  const named = !request.is_anonymous && (request.first_name || request.last_name);
  return (
    <PressableCard onPress={onPress} selected={selected} accessibilityHint="Opens the request">
      <View style={styles.head}>
        <Avatar initials={named ? initials(request) : "?"} size={36} />
        <Text variant="bodyStrong" style={styles.author}>
          {request.mine ? `${author} (you)` : author}
        </Text>
        <Text variant="caption" color={colors.muted}>
          {timeAgo(request.created_at, zone)}
        </Text>
      </View>
      {request.is_answered ? (
        <Text variant="eyebrow" color={colors.success}>
          ANSWERED
        </Text>
      ) : null}
      <Text variant="body" color={request.body ? colors.espresso : colors.muted} numberOfLines={6}>
        {request.body || ENCRYPTED_NOTE}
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
      </View>
    </PressableCard>
  );
}

const styles = StyleSheet.create({
  // At large text sizes in a narrow list column, the time moves under the name
  // instead of squeezing it to a letter per line.
  head: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  author: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  foot: { flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap" },
});
