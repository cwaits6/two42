import { useState } from "react";
import { Alert, Linking, Platform, StyleSheet, View } from "react-native";

import { logWarn } from "@/log";
import { shareCalendarLink } from "@/screens/calendar/calendarLinkActions";
import { NoCalendarApp } from "@/screens/calendar/NoCalendarApp";
import { backend } from "@/services";
import { space } from "@/theme/tokens";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { CALENDAR_LINK, webcalUrl } from "./calendarLink";
import { supperSession } from "./supperSession";

const SOURCE = { route: "/g/[groupId]/group/supper-club", name: "Supper calendar link" };

/** The member's private calendar link: their own tables' suppers, with times and addresses. */
export function CalendarLinkCard({ hasLink }: { hasLink: boolean }) {
  // The link is shown only right after it is made: the server keeps a hash, so it can't be read back.
  const [url, setUrl] = useState<string | null>(null);
  // `hasLink` can turn true on a later read, when the link was made on another device.
  const [madeHere, setMadeHere] = useState(false);
  const made = hasLink || madeHere;
  const [busy, setBusy] = useState(false);
  // Android only: no app on the phone opened the link.
  const [noApp, setNoApp] = useState(false);

  async function makeLink(done: string | null) {
    setBusy(true);
    const result = await backend.supperFeedLink();
    setBusy(false);
    if (!result.ok) {
      // A reset can go through on the server even when its answer is lost, so the old link is no longer offered.
      if (done) {
        setUrl(null);
        setNoApp(false);
      }
      supperSession.say({ kind: "error", text: result.message });
      return;
    }
    setUrl(result.url);
    setMadeHere(true);
    supperSession.say(done ? { kind: "success", text: done } : null);
  }

  function confirmReset() {
    Alert.alert(...alertWords(CALENDAR_LINK.resetTitle, CALENDAR_LINK.resetDescription, CALENDAR_LINK.reset), [
      { text: "Cancel", style: "cancel" },
      { text: CALENDAR_LINK.reset, style: "destructive", onPress: () => void makeLink(CALENDAR_LINK.resetDone) },
    ], { cancelable: true });
  }

  // The failure never names the link: it carries the token.
  async function openInCalendar(link: string) {
    setNoApp(false);
    try {
      await Linking.openURL(webcalUrl(link));
    } catch {
      logWarn(`${SOURCE.name} could not be opened`, undefined, { route: SOURCE.route });
      if (Platform.OS === "android") setNoApp(true);
      else Alert.alert("Couldn’t open your calendar", "Try again.", undefined, { cancelable: true });
    }
  }

  return (
    <Card style={styles.card}>
      <Text variant="heading">{CALENDAR_LINK.title}</Text>
      <Text>{CALENDAR_LINK.about}</Text>
      {url ? (
        <View style={styles.actions}>
          <Button label={CALENDAR_LINK.open} disabled={busy} onPress={() => void openInCalendar(url)} />
          <Button kind="secondary" label="Add on another device" disabled={busy} onPress={() => void shareCalendarLink(url, SOURCE)} />
        </View>
      ) : null}
      {url && noApp ? <NoCalendarApp key={url} link={url} source={SOURCE} disabled={busy} /> : null}
      {!url && !made ? <Button label={CALENDAR_LINK.get} busy={busy} onPress={() => void makeLink(null)} /> : null}
      {made ? <Button kind="secondary" label={CALENDAR_LINK.reset} disabled={busy} onPress={confirmReset} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  actions: { gap: space.sm },
});
