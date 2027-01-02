import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import {
  ANSWER_CHOICES,
  ANSWER_NOTICES_EVERY_DATE,
  ANSWER_NOTICES_FAILED,
  ANSWER_NOTICES_HEADING,
  ANSWER_NOTICES_HELP,
  reachLine,
  SETTINGS_LINK,
  type AnswerChoice,
} from "@/shared/answerNotices";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { besideReadOut } from "@/ui/liveRegion";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

/**
 * A host's own choice of when they hear about answers to the event, or to its
 * series. Shown only to a host. Nothing when the event has no answers to come,
 * or when the choice couldn't be read, rather than one they may not have made.
 */
export function AnswerNotices({ eventId }: { eventId: string }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, refresh, updateData } = useLoad(
    () => backend.answerNotices(viewer, group.groupId, eventId),
    [group.groupId, eventId, viewer.userId],
    "/g/[groupId]/calendar/[id]",
  );
  // Coming back from Settings reads it again, since the switches there change the line.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) refresh();
      focused.current = true;
    }, [refresh]),
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReadOutOnAndroid(failed ? ANSWER_NOTICES_FAILED : null);

  if (state.status !== "ready" || !state.data) return null;
  const { choice, repeats } = state.data;
  const [before, after] = reachLine(state.data);

  async function pick(next: AnswerChoice) {
    if (next === choice) return;
    // updateData, not setData: a read that started before the save would otherwise land the old choice.
    const show = (shown: AnswerChoice) => updateData((held) => held && { ...held, choice: shown });
    show(next);
    setFailed(false);
    setSaving(true);
    const result = await backend.saveAnswerChoice(viewer, eventId, next).catch(() => ({ ok: false as const }));
    setSaving(false);
    show(result.ok ? next : choice);
    setFailed(!result.ok);
  }

  return (
    <Card testID="answer-notices">
      <Text variant="heading">{ANSWER_NOTICES_HEADING}</Text>
      <Segmented options={ANSWER_CHOICES} value={choice} onChange={(next) => void pick(next)} disabled={saving} />
      <View accessibilityLiveRegion={besideReadOut()}>
        {failed ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert">
            {ANSWER_NOTICES_FAILED}
          </Text>
        ) : null}
      </View>
      {choice === "off" ? null : after ? (
        // The whole line is the target: the word alone is smaller than a finger.
        <Pressable
          accessibilityRole="link"
          onPress={() => router.push("/profile/notifications", { withAnchor: true })}
          style={({ pressed }) => [styles.reach, pressed && { opacity: 0.7 }]}
          testID="answer-notices-settings"
        >
          <Text variant="callout">
            {before}
            <Text variant="callout" color={colors.clayText} style={styles.link}>
              {SETTINGS_LINK}
            </Text>
            {after}
          </Text>
        </Pressable>
      ) : (
        <Text variant="callout">{before}</Text>
      )}
      <Text variant="callout" color={colors.muted}>
        {repeats ? `${ANSWER_NOTICES_HELP} ${ANSWER_NOTICES_EVERY_DATE}` : ANSWER_NOTICES_HELP}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  reach: { minHeight: MIN_TARGET, justifyContent: "center" },
  link: { textDecorationLine: "underline" },
});
