import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment, PrayerComment, PrayerWallRow } from "@/data/types";
import { initials } from "@/shared/names";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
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
  onDeleteComment,
  onReportComment,
  actions,
}: {
  request: PrayerWallRow;
  zone: string;
  busy: boolean;
  onTogglePraying: () => void;
  /** Null when the comments couldn't be read. */
  comments: PrayerComment[] | null;
  onComment: (comment: NewPrayerComment) => Promise<WriteResult>;
  onDeleteComment: (comment: PrayerComment) => void;
  onReportComment?: (comment: PrayerComment) => void;
  /** The request's actions button, when it is shown beside the list rather than on its own page. */
  actions?: ReactNode;
}) {
  const colors = useColors();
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
          {actions}
        </AdaptiveRow>
        {request.audience === "prayer_team" ? (
          <Text variant="eyebrow" color={colors.muted}>
            PRAYER TEAM
          </Text>
        ) : null}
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
        <PrayerThread
          request={request}
          comments={comments}
          zone={zone}
          onComment={onComment}
          onDeleteComment={onDeleteComment}
          onReportComment={onReportComment}
        />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { gap: space.md },
  who: adaptiveText,
});
