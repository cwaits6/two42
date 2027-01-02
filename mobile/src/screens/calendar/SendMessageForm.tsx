import { randomUUID } from "expo-crypto";
import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import {
  cleanMessage,
  CLOSE_BODY,
  CLOSE_KEEP,
  CLOSE_LEAVE,
  CLOSE_TITLE,
  COUNT_FAILED,
  countLines,
  formTitle,
  MESSAGE_CHOICES,
  MESSAGE_HELP,
  MESSAGE_LABEL,
  MESSAGE_MAX,
  messageDate,
  NO_ADDRESS,
  replyLine,
  SEND_FAILED,
  SENDING,
  sendLabel,
  WAITING_LIST_HELP,
  WHO_GETS_IT,
  type MessageChoice,
  type MessageCount,
} from "@/shared/hostMessages";
import { eventRootId } from "@/shared/coHosts";
import { replyKey } from "@/shared/replies";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { showDialog } from "@/ui/dialog";
import { Field } from "@/ui/Field";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { publishMessageSent, sentDate } from "./messageSent";

/** Send a message to the people of one date. The web app sends it, by notification first. */
export function SendMessageForm({ groupId, eventId, occurrence }: { groupId: string; eventId: string; occurrence: string | null }) {
  const colors = useColors();
  const styles = useStyles();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload } = useLoad(
    () => Promise.all([backend.event(viewer, groupId, eventId, occurrence), backend.ownAddress()]),
    [groupId, eventId, occurrence],
    "/event-message",
  );
  const [choice, setChoice] = useState<MessageChoice | null>(null);
  const [count, setCount] = useState<MessageCount | null>(null);
  const [countFailed, setCountFailed] = useState(false);
  const [text, setText] = useState("");
  const [sendFailed, setSendFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  // The newest count asked for: a late answer to an earlier choice is dropped.
  const asked = useRef(0);
  // One id for each message written, kept while the same one is tried again.
  const request = useRef({ for: "", id: "" });

  const [detail, address] = state.status === "ready" ? state.data : [null, null];
  const open = detail?.access.canEdit && detail.event.is_rsvp_enabled ? detail : null;
  const message = cleanMessage(text);
  const canSend = !busy && !!open && !!address && !!choice && message !== "" && !!count && count.people > 0;

  async function countFor(picked: MessageChoice) {
    if (!open) return;
    const turn = ++asked.current;
    setChoice(picked);
    setCount(null);
    setCountFailed(false);
    const counted = await backend.hostMessageCount(open.event.id, replyKey(open.event, viewer.timeZone).date, picked).catch(() => null);
    if (turn !== asked.current) return;
    setCount(counted);
    setCountFailed(!counted);
  }

  function cancel() {
    if (busy) return;
    if (!text.trim()) {
      router.back();
      return;
    }
    showDialog(CLOSE_TITLE, CLOSE_BODY, [
      { text: CLOSE_KEEP, style: "cancel" },
      { text: CLOSE_LEAVE, style: "destructive", onPress: () => router.back() },
    ]);
  }

  async function send() {
    if (!canSend || sending.current) return;
    const written = `${choice} ${message}`;
    if (request.current.for !== written) request.current = { for: written, id: randomUUID() };
    sending.current = true;
    setBusy(true);
    setSendFailed(false);
    const { event } = open;
    const { date } = replyKey(event, viewer.timeZone);
    const outcome = await backend
      .sendHostMessage(event.id, { date, choice, message, requestId: request.current.id })
      .catch(() => ({ status: "failed" as const }));
    sending.current = false;
    setBusy(false);
    if (outcome.status === "failed") {
      setSendFailed(true);
      return;
    }
    if (outcome.status === "nobody") {
      asked.current += 1;
      setCount(outcome.count);
      return;
    }
    publishMessageSent({ rootId: eventRootId(event), date: sentDate(event, date), result: outcome.result });
    router.back();
  }

  useFormBack(busy ? stay : text.trim() ? cancel : null);
  // Apart, since a count can fail while the last send's failure still shows.
  useReadOutOnAndroid(sendFailed ? SEND_FAILED : null);
  useReadOutOnAndroid(countFailed ? COUNT_FAILED : null);

  return (
    <>
      <Stack.Screen options={{ title: "", gestureEnabled: !busy && !text.trim() }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!canSend} onPress={() => void send()}>
          {busy ? SENDING : sendLabel(count)}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading the event" /> : null}
        {state.status === "failed" ? <Failed what="the event" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !open ? <Empty message="This event isn’t open to you." /> : null}
        {open ? (
          <>
            <View style={styles.head}>
              <Text variant="title">{formTitle(open.event.title)}</Text>
              <Text variant="body" color={colors.subtle}>
                {messageDate(open.event.start_time, viewer.timeZone)}
              </Text>
            </View>
            {address ? null : (
              <View style={styles.notice}>
                <Text variant="body" accessibilityRole="alert">
                  {NO_ADDRESS}
                </Text>
              </View>
            )}
            <View style={styles.part}>
              <Text variant="label" color={colors.subtle}>
                {WHO_GETS_IT}
              </Text>
              <Segmented<MessageChoice | ""> options={MESSAGE_CHOICES} value={choice ?? ""} disabled={busy} onChange={(picked) => picked && void countFor(picked)} />
              {choice === "everyone" && open.replies !== "unavailable" && (open.replies?.waiting?.size ?? 0) > 0 ? (
                <Text variant="callout" color={colors.muted}>
                  {WAITING_LIST_HELP}
                </Text>
              ) : null}
              <View accessibilityLiveRegion="polite" testID="event-message-count">
                {count
                  ? countLines(count).map((line, index) => (
                      <Text key={line} variant={index === 0 ? "bodyStrong" : "body"}>
                        {line}
                      </Text>
                    ))
                  : null}
              </View>
              {countFailed && choice ? (
                <View style={styles.part}>
                  <Text variant="callout" color={colors.danger} accessibilityRole="alert">
                    {COUNT_FAILED}
                  </Text>
                  <Button kind="secondary" label="Try again" onPress={() => void countFor(choice)} />
                </View>
              ) : null}
            </View>
            <Field
              label={MESSAGE_LABEL}
              hint={MESSAGE_HELP}
              value={text}
              onChangeText={(next) => {
                setText(next);
                setSendFailed(false);
              }}
              multiline
              maxLength={MESSAGE_MAX}
              editable={!busy}
              testID="event-message-text"
            />
            {address ? <Text variant="callout">{replyLine(address)}</Text> : null}
            {sendFailed ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="event-message-failure">
                {SEND_FAILED}
              </Text>
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    head: { gap: space.xs },
    part: { gap: space.sm },
    notice: { borderRadius: radius.md, padding: space.lg, backgroundColor: colors.sunken },
  }),
);
