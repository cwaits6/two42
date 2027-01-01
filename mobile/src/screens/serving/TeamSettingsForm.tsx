import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { AccessibilityInfo, Alert, Pressable, StyleSheet, View, type TextInputInstance } from "react-native";

import type { ServingTeamSettings } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { backend } from "@/services";
import { blockError, sundaysLabel, todayIn } from "@/shared/servingDates";
import { formatSendHour, SEND_HOUR_OPTIONS } from "@/shared/servingReminders";
import { DAY_OPTIONS, EXTRA_WEEKS_OPTIONS, SCHEDULE_OPTIONS } from "@/shared/servingSettingsForm";
import { TEAM_REQUEST_COPY, requestSettingHelp } from "@/shared/teamRequests";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { alertWords } from "@/ui/alertWords";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import {
  dateKey,
  keyDate,
  requestsChange,
  settingsDraft,
  settingsErrors,
  settingsInput,
  TEAM_CHAT_HELP,
  TEAM_CHAT_NOT_CHANGED,
  TEAM_REQUESTS_NOT_CHANGED,
  teamChatChange,
  toggleDay,
  withSchedule,
  type SettingsDraft,
} from "./teamSettingsDraft";
import { teamPageNotice, teamsPageNotice } from "./teamNotices";

const ROUTE = "/g/[groupId]/group/serving/team-settings";

/** Team settings, a modal opened from a team's page or the Teams page. */
export function TeamSettingsForm() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useLoad(
    async () => {
      const [settings, teamChat, requests] = await Promise.all([
        backend.servingTeamSettings(viewer, teamId),
        // Null while the church has Messages off. Only the Team chat switch waits on these, so a failed read hides it and nothing else.
        backend
          .messagesEnabled(viewer)
          .then((on) => (on ? backend.servingTeamChat(viewer, teamId) : null))
          .catch(() => null),
        // A failed read hides the switch and nothing else. Who can approve words its help: unread,
        // the team is described by the stricter rule, as its roster is.
        Promise.all([
          backend.servingTeamRequestsOpen(viewer, teamId),
          backend.servingPrayerTeam(viewer, group).catch(() => undefined),
          backend.servingPermissionTeams(viewer, group).catch(() => undefined),
        ]).then(
          ([open, prayerTeamId, permissionTeamIds]) => ({
            open,
            help: requestSettingHelp({
              isPrayerTeam: prayerTeamId === undefined || prayerTeamId === teamId,
              givesPermissions: permissionTeamIds === undefined || permissionTeamIds.includes(teamId),
            }),
          }),
          () => null,
        ),
      ]);
      return { settings, teamChat, requests };
    },
    [teamId],
    ROUTE,
  );
  if (state.status === "ready") {
    return <SettingsFields teamId={teamId} settings={state.data.settings} teamChat={state.data.teamChat} requests={state.data.requests} />;
  }
  return (
    <>
      <Stack.Screen options={{ title: "Team settings" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Team settings" />
        {state.status === "loading" ? <Loading rows={2} label="Loading team settings" /> : null}
        {state.status === "failed" ? <Failed what="team settings" reference={state.reference} onRetry={reload} /> : null}
      </Screen>
    </>
  );
}

function SettingsFields({
  teamId,
  settings,
  teamChat,
  requests,
}: {
  teamId: string;
  settings: ServingTeamSettings | null;
  /** Null hides the switch. */
  teamChat: boolean | null;
  /** Whether people can ask to join, and the help for this team; null hides the switch. */
  requests: { open: boolean; help: string } | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer } = useGroup();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const router = useRouter();
  const [initial, setInitial] = useState(() => settingsDraft(settings, teamChat ?? undefined, requests?.open));
  const [draft, setDraft] = useState<SettingsDraft>(initial);
  const [errors, setErrors] = useState<{ weeks?: string; dates?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  // Set when a chat change went unanswered and the server couldn't be asked which value it has.
  const chatUnknown = useRef(false);
  // The same for People can ask to join.
  const requestsUnknown = useRef(false);
  // What the server last stored, so a later save keeps a value the form no longer shows.
  const stored = useRef<Pick<ServingTeamSettings, "window_weeks" | "send_hour"> | null>(settings);
  const weeksInput = useRef<TextInputInstance>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const today = keyDate(todayIn(viewer.timeZone), new Date());

  const set = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => setDraft((held) => ({ ...held, [key]: value }));

  function cancel() {
    if (!dirty || busy) {
      router.back();
      return;
    }
    Alert.alert(...alertWords("Leave without saving?", "Your changes to the team settings will be lost.", "Team settings"), [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ], { cancelable: true });
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function save() {
    if (saving.current) return;
    const found = settingsErrors(draft);
    setErrors(found);
    if (found.weeks) weeksInput.current?.focus();
    // The date pickers can't take focus, so VoiceOver hears the error instead.
    else if (found.dates) AccessibilityInfo.announceForAccessibility(found.dates);
    if (found.weeks || found.dates) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const input = settingsInput(draft, stored.current);
    const result = await backend
      .servingSaveSettings(viewer, teamId, input)
      .catch(() => ({ ok: false, message: "Couldn't save the team settings. Try again." }));
    // With the server's value unknown, the switch is written as it stands even when it matches the baseline.
    const chat = !result.ok ? null : chatUnknown.current ? draft.teamChat : teamChatChange(initial, draft);
    let has: boolean | null = null;
    let chatSaved = chat === null || (await backend.servingSetTeamChat(teamId, chat).catch(() => ({ ok: false }))).ok;
    if (chat !== null && !chatSaved) {
      // A failed answer can follow a change the server did make, so the server is asked which it has.
      has = await backend.servingTeamChat(viewer, teamId).catch(() => null);
      chatSaved = has === chat;
      chatUnknown.current = has === null;
    } else if (chat !== null) {
      chatUnknown.current = false;
    }
    // Written only by the server's function, which decides who may set it.
    const asks = !result.ok || !requests ? null : requestsUnknown.current ? draft.requests : requestsChange(initial, draft);
    let asksHas: boolean | null = null;
    let asksSaved = asks === null || (await backend.servingSetTeamRequests(teamId, asks).catch(() => ({ ok: false }))).ok;
    if (asks !== null && !asksSaved) {
      asksHas = await backend.servingTeamRequestsOpen(viewer, teamId).catch(() => null);
      asksSaved = asksHas === asks;
      requestsUnknown.current = asksHas === null;
    } else if (asks !== null) {
      requestsUnknown.current = false;
    }
    saving.current = false;
    setBusy(false);
    if (result.ok) stored.current = { window_weeks: input.window_weeks, send_hour: input.send_hour };
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    (from === "teams" ? teamsPageNotice : teamPageNotice).leave(result);
    publishServingChange();
    if (!chatSaved || !asksSaved) {
      // What did save is the new baseline, with each switch that did not back where the server has it.
      const landed = {
        ...draft,
        teamChat: chatSaved ? draft.teamChat : (has ?? initial.teamChat),
        requests: asksSaved ? draft.requests : (asksHas ?? initial.requests),
      };
      setInitial(landed);
      setDraft(landed);
      setFailure(chatSaved ? TEAM_REQUESTS_NOT_CHANGED : TEAM_CHAT_NOT_CHANGED);
      return;
    }
    router.back();
  }

  function chooseHour() {
    showActionSheet(
      {
        title: "Reminder time",
        options: [...SEND_HOUR_OPTIONS.map((o) => o.label), "Cancel"],
        cancelButtonIndex: SEND_HOUR_OPTIONS.length,
        selectedIndex: SEND_HOUR_OPTIONS.findIndex((o) => Number(o.value) === draft.sendHour),
      },
      (chosen) => {
        const option = SEND_HOUR_OPTIONS[chosen];
        if (option) setDraft((held) => ({ ...held, sendHour: Number(option.value), sendHourChosen: true }));
      },
    );
  }

  const blockCount = draft.schedule === "set" && !blockError(draft.dateFrom, draft.dateTo) ? sundaysLabel(draft.dateFrom, draft.dateTo) : null;

  return (
    <>
      <Stack.Screen options={{ title: "Team settings", gestureEnabled: !busy && !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void save()}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Team settings" />
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="team-settings-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          <SwitchRow
            label="People can sign up"
            value={draft.enabled}
            onChange={(on) => set("enabled", on)}
            disabled={busy}
            testID="team-settings-enabled"
          />
        </Card>

        <Card style={styles.group}>
          <AdaptiveRow style={styles.labelRow} wrap>
            <Text variant="bodyStrong" style={adaptiveText}>
              Serving dates
            </Text>
            {blockCount ? (
              <Text variant="callout" color={colors.muted}>
                {blockCount}
              </Text>
            ) : null}
          </AdaptiveRow>
          <Segmented
            options={SCHEDULE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            value={draft.schedule}
            onChange={(schedule) => setDraft((held) => withSchedule(held, schedule, today))}
            disabled={busy}
          />
          {draft.schedule === "rolling" ? (
            <Field
              ref={weeksInput}
              label="Next (weeks) *"
              value={draft.windowWeeks}
              onChangeText={(value) => set("windowWeeks", value)}
              keyboardType="number-pad"
              maxLength={2}
              editable={!busy}
              error={errors.weeks}
              testID="team-settings-weeks"
            />
          ) : (
            <>
              <AdaptiveRow style={styles.labelRow} wrap>
                <Text variant="bodyStrong" style={adaptiveText}>
                  From *
                </Text>
                <DatePicker
                  testID="team-settings-from"
                  accessibilityLabel="From"
                  value={keyDate(draft.dateFrom, today)}
                  mode="date"
                  display="compact"
                  disabled={busy}
                  onValueChange={(_e, picked) => set("dateFrom", dateKey(picked))}
                />
              </AdaptiveRow>
              <AdaptiveRow style={styles.labelRow} wrap>
                <Text variant="bodyStrong" style={adaptiveText}>
                  To *
                </Text>
                <DatePicker
                  testID="team-settings-to"
                  accessibilityLabel="To"
                  value={keyDate(draft.dateTo, keyDate(draft.dateFrom, today))}
                  mode="date"
                  display="compact"
                  disabled={busy}
                  onValueChange={(_e, picked) => set("dateTo", dateKey(picked))}
                />
              </AdaptiveRow>
              {errors.dates ? (
                <Text variant="caption" color={colors.danger} accessibilityRole="alert">
                  {errors.dates}
                </Text>
              ) : null}
            </>
          )}
        </Card>

        <Card style={styles.group}>
          <Text variant="bodyStrong">Ask for more weeks?</Text>
          <Segmented
            options={EXTRA_WEEKS_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
            value={String(draft.extraWeeks)}
            onChange={(value) => set("extraWeeks", Number(value))}
            disabled={busy}
          />
        </Card>

        <Card style={styles.group}>
          <Text variant="bodyStrong">Reminder days</Text>
          <View style={styles.days}>
            {DAY_OPTIONS.map((day) => {
              const on = draft.reminderDays.includes(day.value);
              return (
                <Pressable
                  key={day.value}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: busy }}
                  disabled={busy}
                  onPress={() => set("reminderDays", toggleDay(draft.reminderDays, day.value))}
                  style={[styles.day, on && styles.dayOn]}
                  testID={`team-settings-day-${day.value}`}
                >
                  <Text variant="label" color={on ? colors.onEspresso : colors.subtle}>
                    {day.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <RowGroup>
          <Row
            label="Reminder time"
            detail={formatSendHour(draft.sendHour)}
            disabled={busy}
            onPress={chooseHour}
            accessibilityHint="Opens the hours to choose from"
            testID="team-settings-hour"
          />
        </RowGroup>
        {teamChat !== null ? (
          <Card>
            <SwitchRow
              label="Team chat"
              detail={TEAM_CHAT_HELP}
              value={draft.teamChat}
              onChange={(on) => set("teamChat", on)}
              disabled={busy}
              testID="team-settings-chat"
            />
          </Card>
        ) : null}
        {requests ? (
          <Card>
            <SwitchRow
              label={TEAM_REQUEST_COPY.setting}
              detail={requests.help}
              value={draft.requests}
              onChange={(on) => set("requests", on)}
              disabled={busy}
              testID="team-settings-requests"
            />
          </Card>
        ) : null}
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    group: { gap: space.md },
    labelRow: { gap: space.md, minHeight: MIN_TARGET },
    days: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    day: {
      minHeight: MIN_TARGET,
      minWidth: MIN_TARGET,
      paddingHorizontal: space.md,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.pill,
      backgroundColor: colors.sunken,
    },
    dayOn: { backgroundColor: colors.espresso },
  }),
);
