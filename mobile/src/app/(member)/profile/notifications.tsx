import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking } from "react-native";

import { ReadError } from "@/data/backend";
import type { PushSettings } from "@/data/types";
import { logWarn } from "@/log";
import {
  askAndRegister,
  permission,
  registeredToken,
  syncRegistration,
  type Permission,
  type Registration,
} from "@/push/notifications";
import { NoticeRows } from "@/screens/account/NoticeRows";
import { showDialog } from "@/screens/churchAdmin/dialog";
import { useViewer } from "@/member/MemberContext";
import { backend, pushDevices } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { NOTICE_SAVE_ACTION, type NoticeChoice, type NoticeChoices } from "@/shared/notificationChoices";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

type Loaded = {
  permission: Permission;
  registration: Registration;
  token: string | null;
  settings: PushSettings | null;
  /** Null when the read failed; the phone's own controls don't depend on it. */
  choices: NoticeChoices | null;
};

export default function Notifications() {
  const colors = useColors();
  const viewer = useViewer();
  // The choices on screen, so a refresh that can't read them keeps them rather than blanking the card.
  const shownChoices = useRef<{ userId: string; choices: NoticeChoices } | null>(null);
  const { state, reload, refresh, refreshing, updateData } = useLoad<Loaded>(
    async () => {
      const choicesRead = backend.noticeChoices(viewer).catch((error: unknown) => {
        if (!(error instanceof ReadError)) logWarn("Notification choices read failed", error, { route: "/settings/notifications" });
        const shown = shownChoices.current;
        return shown && shown.userId === viewer.userId ? shown.choices : null;
      });
      const allowed = await permission();
      // Registering again on every open is how a phone the server refused earlier gets another try.
      const registration = await syncRegistration(pushDevices).catch((error: unknown): Registration => {
        logWarn("Push registration failed", error, { route: "/settings/notifications" });
        return "failed";
      });
      const token = allowed === "granted" ? await registeredToken() : null;
      const settings = token && pushDevices ? await pushDevices.settings(token) : null;
      return { permission: allowed, registration, token, settings, choices: await choicesRead };
    },
    [viewer.userId],
    "/settings/notifications",
  );
  const [saving, setSaving] = useState(false);

  async function turnOn() {
    try {
      if ((await askAndRegister(pushDevices)) === "denied") void Linking.openSettings();
    } catch (error) {
      logWarn("Turning on notifications failed", error, { route: "/settings/notifications" });
    }
    reload();
  }

  async function changeMessages(data: Loaded, messages: boolean) {
    if (!data.token || !data.settings || !pushDevices) return;
    const { token } = data;
    const show = (shown: boolean) => updateData((held) => (held.settings ? { ...held, settings: { messages: shown } } : held));
    show(messages);
    setSaving(true);
    const result = await pushDevices.saveSettings(token, { messages });
    setSaving(false);
    if (!result.ok) {
      show(!messages);
      showDialog("Not saved", result.message);
    }
  }

  // The switches are disabled while a save is pending, so saves can't overlap and a late answer can't undo a newer choice.
  // updateData, not setData: a pull-to-refresh read that started before the save would otherwise land the old value.
  async function changeChoice(choice: NoticeChoice, value: boolean) {
    const show = (shown: boolean) =>
      updateData((data) => (data.choices ? { ...data, choices: { ...data.choices, [choice]: shown } } : data));
    show(value);
    setSaving(true);
    let result;
    try {
      result = await backend.saveNoticeChoice(viewer, choice, value);
    } catch {
      result = { ok: false as const, message: failureMessage(NOTICE_SAVE_ACTION) };
    } finally {
      setSaving(false);
    }
    show(result.ok ? value : !value);
    if (!result.ok) showDialog("Not saved", result.message);
  }

  const data = state.status === "ready" ? state.data : null;
  const loaded = data?.choices ?? null;
  useEffect(() => {
    shownChoices.current = loaded ? { userId: viewer.userId, choices: loaded } : null;
  }, [loaded, viewer.userId]);

  return (
    <>
      <Stack.Screen options={pageTitle("Notifications")} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={1} label="Loading notification settings" /> : null}
        {state.status === "failed" ? (
          <Failed what="notification settings" reference={state.reference} onRetry={reload} />
        ) : null}
        {data && data.permission !== "granted" ? (
          <Card>
            <Text variant="heading">Notifications are off</Text>
            <Text variant="body" color={colors.subtle}>
              {data.permission === "denied"
                ? "Turn on notifications for two42 in your phone’s Settings to hear about events, serving, suppers, announcements and messages."
                : "Get a reminder before your group’s events, before you serve and before a supper, a note when your group posts an announcement, and each new message."}
            </Text>
            <Button
              label={data.permission === "denied" ? "Open Settings" : "Turn on notifications"}
              onPress={data.permission === "denied" ? () => Linking.openSettings() : turnOn}
            />
          </Card>
        ) : null}
        {data ? (
          <Card style={{ gap: space.md }}>
            <Text variant="body" color={colors.subtle}>
              Saved as soon as you change it.
            </Text>
            <NoticeRows choices={data.choices} disabled={saving} onChange={(choice, value) => void changeChoice(choice, value)} />
            {!data.choices ? <NotLoaded /> : null}
          </Card>
        ) : null}
        {data && data.permission === "granted" ? (
          <Card>
            <SwitchRow
              label="Messages"
              detail="When someone sends you a message"
              value={data.settings?.messages ?? true}
              disabled={!data.settings || saving}
              onChange={(value) => void changeMessages(data, value)}
            />
            {data.registration === "failed" ? (
              <Text variant="caption" color={colors.muted}>
                Couldn’t set up notifications on this phone. Pull down to try again.
              </Text>
            ) : !data.settings ? (
              <NotLoaded />
            ) : null}
          </Card>
        ) : null}
      </Screen>
    </>
  );
}

function NotLoaded() {
  const colors = useColors();
  return (
    <Text variant="caption" color={colors.muted}>
      Couldn’t load your notification settings. Pull down to try again.
    </Text>
  );
}
