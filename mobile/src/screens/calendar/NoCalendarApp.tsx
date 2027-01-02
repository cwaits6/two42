import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import type { ShowDialog } from "@/ui/dialog";
import { Text } from "@/ui/Text";

import { copyCalendarLink, shareCalendarLink, type LinkSource } from "./calendarLinkActions";

export const NO_CALENDAR_APP = "No calendar app opened the link";

/**
 * What to do with a calendar link no app on an Android phone opens. `link` is the web address. Give it a new
 * `key` with a new link, so "Link copied" never stands for one the clipboard doesn't hold. `show` says a
 * failed share, in the page's own kind of message.
 */
export function NoCalendarApp({
  link,
  source,
  disabled = false,
  show,
}: {
  link: string;
  source: LinkSource;
  disabled?: boolean;
  show?: ShowDialog;
}) {
  const colors = useColors();
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function copy() {
    const copied = await copyCalendarLink(link, source);
    if (!shown.current) return;
    setResult(copied ? "copied" : "failed");
    AccessibilityInfo.announceForAccessibility(copied ? "Link copied" : "Couldn't copy the link.");
  }

  return (
    <View style={styles.frame} testID="no-calendar-app">
      <Text variant="bodyStrong" accessibilityRole="alert">
        {NO_CALENDAR_APP}
      </Text>
      <Text>
        Google Calendar adds a calendar by link only on a computer. Send yourself the link. On the computer, open Google
        Calendar, select + beside Other calendars, choose From URL and paste it.
      </Text>
      <Text>For another calendar app, copy the link and paste it where the app adds a calendar by URL.</Text>
      <View style={styles.actions}>
        <Button
          kind="secondary"
          label={result === "copied" ? "Link copied" : "Copy link"}
          disabled={disabled}
          onPress={() => void copy()}
        />
        <Button kind="secondary" label="Share link" disabled={disabled} onPress={() => void shareCalendarLink(link, source, show)} />
      </View>
      {result === "failed" ? (
        <Text variant="callout" color={colors.danger}>
          {"Couldn't copy the link."}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { gap: space.md },
  actions: { gap: space.sm },
});
