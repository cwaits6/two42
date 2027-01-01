import { Stack, useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { Alert } from "react-native";

import type { WriteResult } from "@/data/backend";
import { publishServingChange } from "@/member/servingChanges";
import { curly } from "@/screens/calendar/curly";
import { TEAM_PAGE_COPY as COPY } from "@/shared/teamPage";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { teamPageNotice } from "./teamNotices";

/**
 * The frame of a form about a team's page: its bar, and what a save does. A
 * failure keeps the form and what was entered; a success closes it, and the
 * page shows the result with no message.
 */
export function TeamPageForm({
  title,
  saveLabel,
  dirty,
  ready = true,
  save,
  failed,
  children,
}: {
  title: string;
  saveLabel: string;
  /** Leaving now would lose something. */
  dirty: boolean;
  ready?: boolean;
  /** Null when what was entered has a problem, which the form shows itself. */
  save: () => Promise<WriteResult> | null;
  failed: string;
  children: (busy: boolean) => ReactNode;
}) {
  const colors = useColors();
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  function cancel() {
    if (!dirty) {
      router.back();
      return;
    }
    Alert.alert(...alertWords("Leave without saving?", "Your changes will be lost.", title), [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ], { cancelable: true });
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function submit() {
    if (saving.current || !ready) return;
    setFailure(null);
    const sent = save();
    if (!sent) return;
    saving.current = true;
    setBusy(true);
    const result = await sent.catch((): WriteResult => ({ ok: false, message: failed }));
    saving.current = false;
    setBusy(false);
    if (!result.ok) {
      setFailure(curly(result.message));
      return;
    }
    teamPageNotice.leave({ ok: true, message: "" });
    publishServingChange();
    router.back();
  }

  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy && !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          {COPY.cancel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !ready} onPress={() => void submit()}>
          {saveLabel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="team-page-form-failure">
            {failure}
          </Text>
        ) : null}
        {children(busy)}
      </Screen>
    </>
  );
}
