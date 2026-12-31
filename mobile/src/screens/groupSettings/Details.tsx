import { Redirect, Stack, usePreventRemove, type Href } from "expo-router";
import { useRef, useState } from "react";
import { Alert, StyleSheet, View, type TextInputInstance } from "react-native";

import type { GroupDetails } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { markGroupsChanged } from "@/member/groupsChanged";
import { groupAreasChanged } from "@/screens/groupAreas";
import { backend } from "@/services";
import { ROWS as CALENDAR_SUBSCRIPTION_ROWS } from "@/shared/calendarSubscriptionRows";
import type { DetailsFields } from "@/shared/detailsChanges";
import { GROUP_REMINDER_ITEMS } from "@/shared/eventReminders";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { ColorPickerField } from "@/ui/ColorPickerField";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./ChoiceRows";
import { detailsErrors, detailsSave, draftOf, hasChanges, savedAfter, type DetailsDraft, type DetailsErrors } from "./detailsDraft";
import { pickedColor } from "./labelColor";
import { LabelDot } from "./LabelDot";
import { Notice, type NoticeMessage } from "./Notice";
import { PrayerTeamSection } from "./PrayerTeamSection";
import { opensSection } from "./sections";

const ROUTE = "/g/[groupId]/settings/details";

const GROUP_CHAT_HELP =
  "Gives everyone in the group one chat in the two42 app. Turning it off hides the chat and stops new messages; the messages already sent are kept and show again when you turn it back on. New members see messages from when they joined.";

/** Details: the group's name, color, calendar subscriptions, reminders, Supper club and Group chat under one Save, and the prayer team. */
export function Details() {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const allowed = opensSection(group, "leader");
  const { state, reload } = useLoad(
    async () => {
      if (!allowed) return null;
      // Only the Group chat switch waits on this, so a failed read hides the switch and nothing else.
      const [details, messagesOn] = await Promise.all([
        backend.groupDetails(viewer, group.groupId),
        backend.messagesEnabled(viewer).catch(() => false),
      ]);
      return { details, messagesOn };
    },
    [group.groupId, allowed],
    ROUTE,
  );

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  if (state.status === "ready" && state.data) return <DetailsForm details={state.data.details} messagesOn={state.data.messagesOn} />;
  return (
    <>
      <Stack.Screen options={{ title: "Details" }} />
      <Screen>
        <Text variant="callout" color={colors.muted}>{`Changes here apply to ${group.name} only.`}</Text>
        {state.status === "loading" ? <Loading rows={3} label="Loading the group's details" /> : null}
        {state.status === "failed" ? <Failed what="this group's details" reference={state.reference} onRetry={reload} /> : null}
      </Screen>
    </>
  );
}

function DetailsForm({ details, messagesOn }: { details: GroupDetails; messagesOn: boolean }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const [saved, setSaved] = useState<DetailsDraft>(() => draftOf(details));
  const [draft, setDraft] = useState<DetailsDraft>(saved);
  const [errors, setErrors] = useState<DetailsErrors>({});
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const busy = useRef(false);
  const nameInput = useRef<TextInputInstance>(null);
  const dirty = hasChanges(detailsSave(saved, draft));

  // Also while saving: a draft edited back to the old baseline reads clean, but the save still lands.
  usePreventRemove((dirty || saving) && !leaving, ({ repeat }) => {
    Alert.alert("Leave without saving?", "Your changes to this page will be lost.", [
      { text: "Keep editing", style: "cancel" },
      {
        text: "Leave without saving",
        style: "destructive",
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });

  const setFields = (change: (fields: DetailsFields) => DetailsFields) => setDraft((held) => ({ ...held, fields: change(held.fields) }));

  async function save() {
    if (busy.current) return;
    const found = detailsErrors(draft);
    setErrors(found);
    if (found.name) nameInput.current?.focus();
    if (found.name || found.color) return;
    // The fields stay live during the save: anything changed since Save stays on screen and unsaved.
    const sent = detailsSave(saved, draft);
    if (!hasChanges(sent)) return;
    busy.current = true;
    setSaving(true);
    setNotice(null);
    const result = await backend
      .saveGroupDetails(viewer, group.groupId, sent)
      .catch(() => ({ ok: false as const, message: "Couldn't save the group. Try again.", landed: [] }));
    busy.current = false;
    setSaving(false);
    const landed = result.ok ? (["group", "color", "settings"] as const) : result.landed;
    setSaved((held) => savedAfter(held, sent, landed));
    // The group's name and color are on the switcher and the tabs, which read the groups again.
    if ((sent.group && landed.includes("group")) || (sent.color && landed.includes("color"))) markGroupsChanged();
    if (result.ok && (sent.settings?.supper_club_enabled !== undefined || sent.settings?.chat_enabled !== undefined)) groupAreasChanged();
    setNotice(result.ok ? { ok: true, message: "Group saved." } : { ok: false, message: result.message });
  }

  const { fields } = draft;
  return (
    <>
      <Stack.Screen options={{ title: "Details" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={saving || !dirty} onPress={() => void save()}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <Text variant="callout" color={colors.muted}>{`Changes here apply to ${group.name} only.`}</Text>
        <Notice notice={notice} />

        <Section title="Name and description" help="What members see on Home and in the switcher.">
          <Card style={styles.card}>
            <Field
              ref={nameInput}
              label="Group name *"
              value={draft.name}
              onChangeText={(name) => {
                setDraft((held) => ({ ...held, name }));
                setErrors((held) => ({ ...held, name: undefined }));
              }}
              maxLength={120}
              error={errors.name}
              testID="details-name"
            />
            <Field
              label="Description"
              value={draft.description}
              onChangeText={(description) => setDraft((held) => ({ ...held, description }))}
              multiline
              maxLength={1000}
              testID="details-description"
            />
            <Text variant="caption" color={colors.muted}>
              * Required
            </Text>
          </Card>
        </Section>

        <Section title="Group color" help="Used for the group in the switcher, on Home and on calendar events.">
          <Card style={styles.card}>
            <View style={styles.colorRow}>
              <LabelDot color={fields.color} />
              <ColorPickerField
                style={styles.picker}
                selection={fields.color}
                saved={saved.fields.color}
                onSelectionChange={(value) => {
                  const color = pickedColor(value);
                  if (!color) return;
                  setFields((held) => ({ ...held, color }));
                  setErrors((held) => ({ ...held, color: undefined }));
                }}
              />
            </View>
            {errors.color ? (
              <Text variant="caption" color={colors.danger} accessibilityRole="alert">
                {errors.color}
              </Text>
            ) : null}
          </Card>
        </Section>

        <Section
          title="Calendar subscriptions"
          help="What members' calendar apps get when they subscribe to this group's calendar. Anything turned off is replaced by a link to the event page, where signed-in members see everything. An event can choose differently when it's added or edited."
        >
          <Card style={styles.card}>
            {CALENDAR_SUBSCRIPTION_ROWS.map((row) => (
              <SwitchRow
                key={row.key}
                label={row.label}
                detail={row.description}
                value={fields.calendar[row.key]}
                onChange={(next) => setFields((held) => ({ ...held, calendar: { ...held.calendar, [row.key]: next } }))}
              />
            ))}
          </Card>
        </Section>

        <Section title="Event reminders">
          <Card style={styles.card}>
            <SwitchRow
              label="Send event reminders"
              value={fields.reminders.enabled}
              onChange={(enabled) => setFields((held) => ({ ...held, reminders: { ...held.reminders, enabled } }))}
            />
          </Card>
          <ChoiceRows
            title="Default for new events"
            options={GROUP_REMINDER_ITEMS}
            value={String(fields.reminders.defaultDays)}
            disabled={!fields.reminders.enabled}
            onChange={(next) => setFields((held) => ({ ...held, reminders: { ...held.reminders, defaultDays: Number(next) } }))}
            testID="details-reminder"
          />
        </Section>

        <Section title="Supper club">
          <Card style={styles.card}>
            <SwitchRow
              label="Supper club"
              detail="Adds the Supper club page to the group's menu. Turning it off hides the page and keeps every rotation."
              value={fields.supperClub}
              onChange={(supperClub) => setFields((held) => ({ ...held, supperClub }))}
              testID="details-supper-club"
            />
            {fields.supperClub ? (
              <Field
                label="About hosting"
                value={fields.aboutHosting}
                onChangeText={(aboutHosting) => setFields((held) => ({ ...held, aboutHosting }))}
                multiline
                maxLength={2000}
                testID="details-about-hosting"
              />
            ) : null}
          </Card>
        </Section>

        {messagesOn ? (
          <Section title="Group chat">
            <Card style={styles.card}>
              <SwitchRow
                label="Group chat"
                detail={GROUP_CHAT_HELP}
                value={draft.fields.chat}
                onChange={(chat) => setDraft((held) => ({ ...held, fields: { ...held.fields, chat } }))}
                testID="details-group-chat"
              />
            </Card>
          </Section>
        ) : null}

        <PrayerTeamSection />
      </Screen>
    </>
  );
}

export function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  const colors = useColors();
  return (
    <View style={styles.section}>
      <Text variant="heading" accessibilityRole="header">
        {title}
      </Text>
      {help ? (
        <Text variant="callout" color={colors.muted}>
          {help}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  card: { gap: space.md },
  colorRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  picker: { flex: 1 },
});
