import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment, PrayerComment, PrayerWallRow } from "@/data/types";
import { initials } from "@/shared/names";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { PrayerThread } from "./PrayerThread";

export function PrayerDetail({
  request,
  zone,
  busy,
  onTogglePraying,
  comments,
  onComment,
}: {
  request: PrayerWallRow;
  zone: string;
  busy: boolean;
  onTogglePraying: () => void;
  /** Null when the comments couldn't be read. */
  comments: PrayerComment[] | null;
  onComment: (comment: NewPrayerComment) => Promise<WriteResult>;
}) {
  const named = !request.is_anonymous && (request.first_name || request.last_name);
  return (
    <View style={styles.stack}>
      <Card>
        <AdaptiveRow style={styles.head}>
          <Avatar initials={named ? initials(request) : "?"} photo={named ? request.avatar_url : null} />
          <View style={styles.who}>
            <Text variant="bodyStrong">{request.mine ? "You" : prayerAuthorLabel(request)}</Text>
            <Text variant="caption" color={colors.muted}>
              {timeAgo(request.created_at, zone)}
            </Text>
          </View>
        </AdaptiveRow>
        {request.is_answered ? (
          <Text variant="eyebrow" color={colors.success}>
            ANSWERED
          </Text>
        ) : null}
        <Text variant="body" selectable>
          {request.body}
        </Text>
        <Button
          kind={request.i_am_praying ? "primary" : "secondary"}
          label={request.i_am_praying ? "You’re praying" : "I’m praying"}
          busy={busy}
          onPress={onTogglePraying}
        />
        <Text variant="callout" color={colors.muted}>
          {`${request.praying_count} praying`}
        </Text>
      </Card>
      <Card>
        <Text variant="heading">Comments</Text>
        <PrayerThread request={request} comments={comments} zone={zone} onComment={onComment} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { gap: space.md },
  who: adaptiveText,
});
