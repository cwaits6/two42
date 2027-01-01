import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { curly } from "@/screens/calendar/curly";
import { backend } from "@/services";
import { ASK_NOTE_HELP, ASK_TEAM, emailReachCopy } from "@/shared/emailTeam";
import { failureMessage } from "@/shared/errorCopy";
import { formatServingDate } from "@/shared/servingDates";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { teamPageNotice } from "./teamNotices";

const ROUTE = "/g/[groupId]/group/serving/email";

/**
 * Ask the team: the open dates and a personal note. The web app sends them,
 * to each person's phone or by email. A failed send leaves the form open with its text.
 */
export function EmailTeamForm() {
  const colors = useColors();
  const styles = useStyles();
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useLoad(
    () => Promise.all([backend.servingTeam(viewer, group, teamId), backend.servingEmailReach(teamId).catch(() => null)]),
    [group.groupId, teamId],
    ROUTE,
  );
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const read = state.status === "ready" ? state.data[0] : null;
  const copy = emailReachCopy(state.status === "ready" ? state.data[1] : null);
  const taken = new Set(read?.signups.map((s) => s.service_date) ?? []);
  const openDates = read ? read.dates.filter((d) => !taken.has(d)) : [];

  function cancel() {
    if (!message.trim() || busy) {
      router.back();
      return;
    }
    Alert.alert(...alertWords("Leave without sending?", "Your note will be lost.", ASK_TEAM), [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without sending", style: "destructive", onPress: () => router.back() },
    ], { cancelable: true });
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    const result = await backend
      .servingEmailTeam(teamId, message)
      .catch(() => ({ ok: false, message: failureMessage("ask the team") }));
    sending.current = false;
    setBusy(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    teamPageNotice.leave(result);
    router.back();
  }

  const title = read ? `Ask ${read.team.name}` : ASK_TEAM;
  const canSend = state.status === "ready" && !!read && openDates.length > 0 && !copy.nobody;

  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy && !message.trim() }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !canSend} onPress={() => void send()}>
          {busy ? "Sending…" : copy.send}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the open dates" /> : null}
        {state.status === "failed" ? <Failed what="the open dates" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !read ? <Empty message="This team isn’t open to you." /> : null}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="email-team-failure">
            {failure}
          </Text>
        ) : null}
        {read ? (
          <>
            {copy.nobody ? (
              <View style={styles.nobody}>
                <Text variant="body">
                  No one on this team can be reached by phone or email yet. Add people under Team members on the team’s page first.
                </Text>
              </View>
            ) : (
              <Text variant="callout" color={colors.muted}>
                {copy.intro}
              </Text>
            )}
            {openDates.length === 0 ? (
              <Empty message="Every date is covered." />
            ) : (
              <Card style={styles.dates} accessibilityLabel="Open dates">
                {openDates.map((d) => (
                  <Text key={d} variant="body">
                    {`• ${formatServingDate(d, read.today)}`}
                  </Text>
                ))}
              </Card>
            )}
            <Field
              label="Add a personal note"
              value={message}
              onChangeText={(note) => {
                setMessage(note);
                setFailure(null);
              }}
              multiline
              maxLength={1000}
              editable={!busy}
              hint={curly(ASK_NOTE_HELP)}
              testID="email-team-note"
            />
          </>
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    nobody: { borderRadius: radius.md, padding: space.lg, backgroundColor: colors.sunken },
    dates: { gap: space.xs },
  }),
);
