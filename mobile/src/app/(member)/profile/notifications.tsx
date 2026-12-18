import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking } from "react-native";

import { EMAIL_SETTING_ROWS, type EmailSetting, type EmailSettings } from "@/data/accountWrites";
import { ReadError } from "@/data/backend";
import type { PushSettings } from "@/data/types";
import { logWarn } from "@/log";
import {
  askAndRegister,
  permission,
  registerIfAllowed,
  registeredToken,
  type Permission,
  type Registration,
} from "@/push/notifications";
import { useViewer } from "@/member/MemberContext";
import { backend, pushDevices } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

type Loaded = {
  permission: Permission;
  registration: Registration;
  token: string | null;
  settings: PushSettings | null;
  /** Null when the read failed; the phone's own controls don't depend on it. */
  email: EmailSettings | null;
};

export default function Notifications() {
  const viewer = useViewer();
  // The email settings on screen, so a refresh whose email read fails keeps them rather than blanking the card.
  const shownEmail = useRef<{ userId: string; email: EmailSettings } | null>(null);
  const { state, reload, refresh, refreshing, setData, updateData } = useLoad<Loaded>(
    async () => {
      const emailRead = backend.emailSettings(viewer).catch((error: unknown) => {
        if (!(error instanceof ReadError)) logWarn("Email settings read failed", error, { route: "/settings/notifications" });
        const shown = shownEmail.current;
        return shown && shown.userId === viewer.userId ? shown.email : null;
      });
      const allowed = await permission();
      // Registering again on every open is how a phone the server refused earlier gets another try.
      const registration = allowed === "granted" ? await registerIfAllowed(pushDevices) : "off";
      const token = allowed === "granted" ? await registeredToken() : null;
      const settings = token && pushDevices ? await pushDevices.settings(token) : null;
      return { permission: allowed, registration, token, settings, email: await emailRead };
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

  async function change(data: Loaded, key: keyof PushSettings, value: boolean) {
    if (!data.token || !data.settings || !pushDevices) return;
    const next = { ...data.settings, [key]: value };
    setData({ ...data, settings: next });
    setSaving(true);
    const result = await pushDevices.saveSettings(data.token, next);
    setSaving(false);
    if (!result.ok) {
      setData(data);
      Alert.alert("Not saved", result.message);
    }
  }

  // The switches are disabled while a save is pending, so saves can't overlap and a late answer can't undo a newer choice.
  // updateData, not setData: a pull-to-refresh read that started before the save would otherwise land the old value.
  async function changeEmail(key: EmailSetting, value: boolean) {
    const show = (shown: boolean) =>
      updateData((data) => (data.email ? { ...data, email: { ...data.email, [key]: shown } } : data));
    show(value);
    setSaving(true);
    let result;
    try {
      result = await backend.saveEmailSetting(viewer, key, value);
    } catch {
      result = { ok: false as const, message: failureMessage("save your email setting") };
    } finally {
      setSaving(false);
    }
    show(result.ok ? value : !value);
    if (!result.ok) Alert.alert("Not saved", result.message);
  }

  const data = state.status === "ready" ? state.data : null;
  const loadedEmail = data?.email ?? null;
  useEffect(() => {
    shownEmail.current = loadedEmail ? { userId: viewer.userId, email: loadedEmail } : null;
  }, [loadedEmail, viewer.userId]);

  return (
    <>
      <Stack.Screen options={{ title: "Notifications" }} />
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
                ? "Turn on notifications for two42 in your phone’s Settings to get event reminders, announcements and messages."
                : "Get a reminder before events you’re going to, a note when your group posts an announcement, and each new message."}
            </Text>
            <Button
              label={data.permission === "denied" ? "Open Settings" : "Turn on notifications"}
              onPress={data.permission === "denied" ? () => Linking.openSettings() : turnOn}
            />
          </Card>
        ) : null}
        {data && data.permission === "granted" ? (
          <Card>
            <SwitchRow
              label="Event reminders"
              detail="Before events you answered Going or Maybe to"
              value={data.settings?.event_reminders ?? true}
              disabled={!data.settings || saving}
              onChange={(value) => change(data, "event_reminders", value)}
            />
            <SwitchRow
              label="Announcements"
              detail="When one of your groups posts an announcement"
              value={data.settings?.announcements ?? true}
              disabled={!data.settings || saving}
              onChange={(value) => change(data, "announcements", value)}
            />
            <SwitchRow
              label="Messages"
              detail="When someone sends you a message"
              value={data.settings?.messages ?? true}
              disabled={!data.settings || saving}
              onChange={(value) => change(data, "messages", value)}
            />
            {data.registration === "failed" ? (
              <Text variant="caption" color={colors.muted}>
                Couldn’t set up notifications on this phone. Pull down to try again.
              </Text>
            ) : !data.settings ? (
              <Text variant="caption" color={colors.muted}>
                These switches aren’t available yet. Pull down to try again.
              </Text>
            ) : null}
          </Card>
        ) : null}
        {data ? (
          <Card style={{ gap: space.md }}>
            <Text variant="heading">Email</Text>
            <Text variant="body" color={colors.subtle}>
              Saved as soon as you change it.
            </Text>
            {EMAIL_SETTING_ROWS.map((row) => (
              <SwitchRow
                key={row.key}
                label={row.label}
                value={data.email?.[row.key] ?? true}
                disabled={!data.email || saving}
                onChange={(value) => void changeEmail(row.key, value)}
              />
            ))}
            {!data.email ? (
              <Text variant="caption" color={colors.muted}>
                Couldn’t load your email settings. Pull down to try again.
              </Text>
            ) : null}
          </Card>
        ) : null}
      </Screen>
    </>
  );
}
