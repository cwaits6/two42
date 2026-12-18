import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { colors } from "@/theme/tokens";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

/** How far a swipe left slides the messages over, making room for their times. */
export const TIME_COLUMN = 76;
/** How far a message is swiped right before letting go replies to it. */
export const REPLY_AT = 64;

const SETTLE = { duration: 180 };

/**
 * One message in the conversation, with its time down the right edge. `reveal` is shared by every
 * row: a swipe left on any message slides them all over, and letting go slides them back. A swipe
 * right moves this message alone, and letting go past `REPLY_AT` replies to it. Neither moves with
 * Reduce Motion on; a tap shows the time instead (`timeShown`).
 */
export function SwipeRow({
  reveal,
  time,
  still,
  timeShown,
  canReply,
  onReply,
  children,
}: {
  reveal: SharedValue<number>;
  time: string;
  /** Reduce Motion is on. */
  still: boolean;
  timeShown: boolean;
  canReply: boolean;
  onReply: () => void;
  children: ReactNode;
}) {
  const drag = useSharedValue(0);
  const pan = usePanGesture({
    enabled: !still,
    // Moving sideways first claims the touch; moving up or down first leaves it to the list's scroll.
    activeOffsetX: [-12, 12],
    failOffsetY: [-10, 10],
    onUpdate: (event) => {
      "worklet";
      if (event.translationX < 0) {
        reveal.set(Math.max(event.translationX, -TIME_COLUMN));
        drag.set(0);
      } else {
        drag.set(canReply ? Math.min(event.translationX, REPLY_AT * 1.4) : 0);
        reveal.set(0);
      }
    },
    onFinalize: (event) => {
      "worklet";
      // A swipe the system took over, such as by a call, replies to nothing.
      const replying = !event.canceled && drag.get() >= REPLY_AT;
      reveal.set(withTiming(0, SETTLE));
      drag.set(withSpring(0, { damping: 18, stiffness: 220 }));
      if (replying) scheduleOnRN(onReply);
    },
  });

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: reveal.get() + drag.get() }] }));
  const timeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(-reveal.get(), [0, TIME_COLUMN], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateX: TIME_COLUMN + reveal.get() }],
  }));
  const replyHint = useAnimatedStyle(() => ({ opacity: interpolate(drag.get(), [0, REPLY_AT], [0, 1], Extrapolation.CLAMP) }));

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.row}>
        <Animated.View style={[styles.replyHint, replyHint]} importantForAccessibility="no-hide-descendants" accessible={false}>
          <Icon name="reply" size={20} tintColor={colors.clayText} />
        </Animated.View>
        <Animated.View style={slide}>{children}</Animated.View>
        {/* VoiceOver reads the time with the message, so the column is for the eye only. */}
        <Animated.View
          style={[styles.time, timeStyle]}
          importantForAccessibility="no-hide-descendants"
          accessible={false}
          pointerEvents="none"
        >
          <Text variant="caption" color={colors.muted} maxFontSizeMultiplier={1.4}>
            {time}
          </Text>
        </Animated.View>
        {still && timeShown ? (
          <Text variant="caption" color={colors.muted} style={styles.tapped} testID="message-time">
            {time}
          </Text>
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  row: { overflow: "visible" },
  replyHint: { position: "absolute", left: 0, top: 0, bottom: 0, justifyContent: "center" },
  time: { position: "absolute", right: 0, top: 0, bottom: 0, width: TIME_COLUMN, justifyContent: "center", alignItems: "flex-end" },
  tapped: { alignSelf: "center", paddingVertical: 2 },
});
