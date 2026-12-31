import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View, type HostInstance } from "react-native";

import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

// VoiceOver settles on the new page, or comes back from a system sheet, before it can be moved.
const FOCUS_DELAY_MS = 600;
// Longer than the gap in a double tap, so its second tap can't choose from the page that just appeared.
export const ARRIVING_MS = 400;

/** What Messages has to say above the page that takes its list's place. */
export const AbovePage = createContext<ReactNode>(null);

/**
 * One step's page. Give it a `key` of its step: every page is the same scroll view in the same
 * place, so without one the next page opens at the last one's scroll position.
 */
export function Page({
  title,
  body,
  testID,
  focus,
  children,
}: {
  title: string;
  body: string;
  testID: string;
  /** Moves VoiceOver to the title, for a page that took another's place. */
  focus: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  const above = useContext(AbovePage);
  const heading = useRef<HostInstance>(null);
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setArriving(false), ARRIVING_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
    }, FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [focus]);
  return (
    <Screen>
      {above}
      <View style={styles.block} testID={testID}>
        <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={title}>
          <Text variant="title">{title}</Text>
        </View>
        <Text variant="body" color={colors.subtle}>
          {body}
        </Text>
      </View>
      <View style={styles.choices} pointerEvents={arriving ? "none" : "auto"} collapsable={false} testID="backup-choices">
        {children}
      </View>
    </Screen>
  );
}

export function Failure({ message }: { message: string | null }) {
  const colors = useColors();
  return message ? (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert">
      {message}
    </Text>
  ) : null;
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  choices: { gap: space.lg },
});
