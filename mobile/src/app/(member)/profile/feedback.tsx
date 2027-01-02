import { Redirect, Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import { FEEDBACK_KINDS, FEEDBACK_MAX, FEEDBACK_SENT, type FeedbackKind } from "@/data/accountWrites";
import { useViewer } from "@/member/MemberContext";
import { settingsNotice } from "@/screens/account/settingsNotice";
import { useHoldBack } from "@/screens/churchAdmin/useHoldBack";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

export default function SendFeedback() {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  const [kind, setKind] = useState<FeedbackKind>("idea");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useHoldBack(busy);
  // An object, so a second empty send still refocuses.
  const [focus, setFocus] = useState<object | null>(null);
  const input = useRef<TextInputInstance>(null);
  const sending = useRef(false);

  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);

  async function send() {
    // The toolbar button stays live for a tap that lands before it shows as disabled.
    if (sending.current) return;
    sending.current = true;
    setFailure(null);
    setBusy(true);
    let result;
    try {
      result = await backend.sendFeedback(kind, message);
    } catch {
      result = { ok: false as const, message: failureMessage("send your feedback") };
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (result.ok) {
      settingsNotice.leave(FEEDBACK_SENT);
      router.back();
    } else if ("error" in result) {
      setError(result.error);
      setFocus({});
    } else setFailure(result.message);
  }

  // The route that takes feedback refuses someone still waiting for approval.
  if (viewer.role === "pending") return <Redirect href="/" />;

  return (
    <>
      {/* Closed mid-send, the send's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title: "Send feedback", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void send()}>
          Send
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Send feedback" />
        <Text variant="callout" color={colors.muted}>
          Spotted a problem, or have an idea to make the app better? Tell us here.
        </Text>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="feedback-failure">
            {failure}
          </Text>
        ) : null}
        <Card style={{ gap: space.lg }}>
          <View style={{ gap: space.sm }}>
            <Text variant="label" color={colors.subtle}>
              What kind of feedback is this?
            </Text>
            <Segmented options={FEEDBACK_KINDS} value={kind} onChange={setKind} disabled={busy} />
          </View>
          <Field
            ref={input}
            label="Tell us what happened, or what you'd like *"
            value={message}
            onChangeText={(value) => {
              setMessage(value);
              setError(null);
              setFailure(null);
            }}
            maxLength={FEEDBACK_MAX}
            error={error}
            editable={!busy}
            multiline
            autoFocus
            testID="feedback-message"
          />
        </Card>
      </Screen>
    </>
  );
}
