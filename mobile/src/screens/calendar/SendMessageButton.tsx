import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Event } from "@/data/types";
import { resultLines, SEND_MESSAGE, type MessageResult } from "@/shared/hostMessages";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { useMessageSent } from "./messageSent";

/** Opens the form a host writes to the people of one date with, and says how the last send went. */
export function SendMessageButton({ event, groupId, date }: { event: Event; groupId: string; date: string }) {
  const router = useRouter();
  const [result, setResult] = useState<MessageResult | null>(null);
  useMessageSent(event.id, date, setResult);
  return (
    <View style={styles.stack}>
      <Button
        kind="secondary"
        label={SEND_MESSAGE}
        onPress={() =>
          router.push({ pathname: "/event-message", params: { groupId, eventId: event.id, occurrence: event.start_time } } as Href)
        }
        testID="event-send-message"
      />
      <View accessibilityLiveRegion="polite">
        {result ? (
          <Text variant="bodyStrong" accessibilityRole="alert" testID="event-message-result">
            {resultLines(result).join(" ")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ stack: { gap: space.sm } });
