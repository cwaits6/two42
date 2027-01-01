import { StyleSheet, View } from "react-native";

import { TEAM_REQUEST_COPY } from "@/shared/teamRequests";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/**
 * Ask to join for a person who can ask, then Request sent with Cancel request
 * until someone answers. The server decides who may ask.
 */
export function AskToJoin({
  waiting,
  busy,
  onAsk,
  onCancel,
}: {
  /** The person's own request waits for an answer. */
  waiting: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  if (waiting) {
    return (
      <Card testID="team-request-sent">
        <View style={styles.text}>
          <Text variant="heading" accessibilityRole="header">
            {TEAM_REQUEST_COPY.sent}
          </Text>
          <Text variant="callout" color={colors.muted}>
            {TEAM_REQUEST_COPY.waiting}
          </Text>
        </View>
        <Button kind="secondary" label={TEAM_REQUEST_COPY.cancel} disabled={busy} onPress={onCancel} testID="team-request-cancel" />
      </Card>
    );
  }
  return (
    <Card testID="team-request-invite">
      <Text variant="body">{TEAM_REQUEST_COPY.invite}</Text>
      <Button label={TEAM_REQUEST_COPY.ask} disabled={busy} onPress={onAsk} testID="team-request-ask" />
    </Card>
  );
}

const styles = StyleSheet.create({
  text: { gap: 2 },
});
