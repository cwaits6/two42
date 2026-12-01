import { StyleSheet, View } from "react-native";

import type { PrayerWallRow } from "@/data/types";
import { initials } from "@/shared/names";
import { openWeb } from "@/shared/openWeb";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { ENCRYPTED_NOTE } from "./PrayerCard";

export function PrayerDetail({
  request,
  zone,
  busy,
  onTogglePraying,
}: {
  request: PrayerWallRow;
  zone: string;
  busy: boolean;
  onTogglePraying: () => void;
}) {
  const named = !request.is_anonymous && (request.first_name || request.last_name);
  const webPath = `/g/${request.group_id}/prayer`;
  return (
    <View style={styles.stack}>
      <Card>
        <AdaptiveRow style={styles.head}>
          <Avatar initials={named ? initials(request) : "?"} />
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
        <Text variant="body" color={request.body ? colors.espresso : colors.muted} selectable>
          {request.body || ENCRYPTED_NOTE}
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
        <Text variant="callout" color={colors.subtle}>
          Read and add comments on the web.
        </Text>
        <Button kind="secondary" label="Open comments on the web" onPress={() => openWeb(webPath)} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { gap: space.md },
  who: adaptiveText,
});
