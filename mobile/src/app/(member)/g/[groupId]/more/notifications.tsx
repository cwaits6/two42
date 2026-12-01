import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, Linking } from "react-native";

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
import { pushDevices } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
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
};

export default function Notifications() {
  const { state, reload, refresh, refreshing, setData } = useLoad<Loaded>(
    async () => {
      const allowed = await permission();
      // Registering again on every open is how a phone the server refused earlier gets another try.
      const registration = allowed === "granted" ? await registerIfAllowed(pushDevices) : "off";
      const token = allowed === "granted" ? await registeredToken() : null;
      const settings = token && pushDevices ? await pushDevices.settings(token) : null;
      return { permission: allowed, registration, token, settings };
    },
    [],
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

  const data = state.status === "ready" ? state.data : null;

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
                ? "Turn on notifications for two42 in your phone’s Settings to get event reminders and announcements."
                : "Get a reminder before events you’re going to, and a note when your group posts an announcement."}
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
      </Screen>
    </>
  );
}
