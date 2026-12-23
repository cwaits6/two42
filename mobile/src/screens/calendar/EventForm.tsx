import { Stack, useNavigation, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { EditableEvent } from "@/data/eventColumns";
import type { EventFormSettings } from "@/data/eventWrites";
import type { GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { SHOW_ATTENDEES_HELP, SHOW_ATTENDEES_LABEL } from "@/shared/attendees";
import { WHOLE_EVENT_LINE } from "@/shared/coHosts";
import { SHARE_ALL, sharingSummary, type CalendarSharing } from "@/shared/calendarSharing";
import { REMINDER_DAYS, reminderLabel } from "@/shared/eventReminders";
import { zoneName } from "@/shared/eventTimes";
import { LEAD_LABELS, LEAD_OPTIONS, meetingIntro } from "@/shared/meetingFields";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { formatEventDate, isoToLocalInput, localToUTCISO } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { showActionSheet } from "@/ui/actionSheet";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { canManageCalendar } from "./canManageCalendar";
import { CoHosts } from "./CoHosts";
import { curly } from "./curly";
import { publishEventChange } from "./eventChanges";
import {
  dateOnlyRow,
  editEventErrors,
  editEventValues,
  END_MODE_LABELS,
  eventUpdate,
  everyDateOnlyChanges,
  hasErrors,
  isSeries,
  loadedTimes,
  newEventErrors,
  newEventRow,
  newEventValues,
  RECURRENCE_LABELS,
  type EventFormErrors,
  type EventFormValues,
  type RecurrenceEndMode,
  type RecurrenceFrequency,
  withStart,
} from "./eventFormRows";
import { HeadCountFields } from "./HeadCountFields";

const SHARING_ROWS: { key: keyof CalendarSharing; label: string; description: string }[] = [
  { key: "joinDetails", label: "Join details", description: "The meeting link, ID and passcode." },
  { key: "notes", label: "Notes", description: "The description." },
  { key: "location", label: "Location", description: "Where the event is." },
];

/** Asks for one of `labels` in a native action sheet. */
function choose<T extends string>(title: string, labels: Record<T, string>, onChosen: (value: T) => void) {
  const values = Object.keys(labels) as T[];
  showActionSheet(
    { title, options: [...values.map((v) => labels[v]), "Cancel"], cancelButtonIndex: values.length },
    (index) => {
      if (index < values.length) onChosen(values[index]);
    },
  );
}

/** The error each field clears once it is changed. */
const ERROR_KEYS: Partial<Record<keyof EventFormValues, keyof EventFormErrors>> = {
  title: "title",
  end: "end_time",
  count: "recurrence_count",
  until: "recurrence_until",
  meetingUrl: "meeting_url",
};

const REMINDER_LABELS = Object.fromEntries(REMINDER_DAYS.map((days) => [String(days), reminderLabel(days)])) as Record<string, string>;

/** Add event, or Edit event when `eventId` is given; `groupId` is the group the event belongs to. */
export function EventFormScreen({
  groupId,
  eventId,
  occurrence,
  date,
}: {
  groupId: string;
  eventId?: string;
  occurrence?: string | null;
  date?: string | null;
}) {
  const { viewer } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const group = groups.find((g) => g.groupId === groupId);
  const manages = !!group && canManageCalendar(group);
  const title = eventId ? "Edit event" : "Add event";
  const { state, reload } = useLoad(
    async () => {
      // Without Manage calendar, only an event's own hosts open its form.
      const access = manages
        ? { canEdit: true, canDelete: true }
        : group && eventId
          ? await backend.eventAccess(viewer, groupId, eventId)
          : { canEdit: false, canDelete: false };
      if (!access.canEdit) return null;
      const [settings, event] = await Promise.all([
        backend.eventFormSettings(viewer, groupId),
        eventId ? backend.eventForEdit(viewer, groupId, eventId) : Promise.resolve(null),
      ]);
      return { settings, event, canDelete: access.canDelete };
    },
    [groupId, eventId ?? "", manages, !!group],
    eventId ? "/g/[groupId]/calendar/[id]/edit" : "/g/[groupId]/calendar/new",
  );

  const waiting = (body: React.ReactNode) => (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>{body}</Screen>
    </>
  );

  const refused = eventId
    ? "Only this event’s hosts, a leader or someone with Manage calendar can change it."
    : "Only a leader or someone with Manage calendar can change this group’s events.";
  if (!group || (!manages && !eventId)) return waiting(<Empty message={refused} />);
  if (state.status === "loading") return waiting(<Loading rows={4} label="Loading the form" />);
  if (state.status === "failed") return waiting(<Failed what="the event" reference={state.reference} onRetry={reload} />);
  const loaded = state.data;
  if (!loaded) return waiting(<Empty message={refused} />);
  if (eventId && !loaded.event) return waiting(<Empty message="This event isn’t on the calendar any more." />);
  // A date of a series is edited from its series' row; any other row ignores the date it was opened for.
  const forDate = loaded.event && isSeries(loaded.event) ? (occurrence ?? null) : null;
  return (
    <EventFormBody
      key={`${groupId}|${eventId ?? "new"}|${forDate ?? ""}`}
      title={title}
      group={group}
      settings={loaded.settings}
      event={loaded.event}
      canDelete={loaded.canDelete}
      occurrence={forDate}
      date={date ?? null}
    />
  );
}

function EventFormBody({
  title,
  group,
  settings,
  event,
  canDelete,
  occurrence,
  date,
}: {
  title: string;
  group: GroupMembership;
  settings: EventFormSettings;
  event: EditableEvent | null;
  /** Whether the viewer changes the event's co-hosts; a co-host doesn't. */
  canDelete: boolean;
  occurrence: string | null;
  date: string | null;
}) {
  const { viewer } = useGroup();
  const zone = viewer.timeZone;
  const router = useRouter();
  const navigation = useNavigation();
  const back = useBackWhileOpen();
  const [loadedAt] = useState(() => (event ? loadedTimes(event, occurrence, zone) : null));
  const [initial] = useState<EventFormValues>(() =>
    event && loadedAt ? editEventValues(event, loadedAt, settings.sharing) : newEventValues(zone, settings.reminders, date),
  );
  const [values, setValues] = useState(initial);
  const [sharingTouched, setSharingTouched] = useState(false);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [coHostPending, setCoHostPending] = useState(false);
  const pending = saving || coHostPending;
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  // A swipe down would close the sheet without asking; with changes to lose, only Cancel closes it.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !dirty && !pending });
  }, [navigation, dirty, pending]);

  const editing = !!event;
  const series = !!event && isSeries(event);
  const moved = !!event?.series_id;
  const repeating = editing ? series : values.repeats;
  const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) => {
    setValues((held) => ({ ...held, [key]: value }));
    const errorKey = ERROR_KEYS[key];
    if (errorKey) setErrors((held) => (held[errorKey] ? { ...held, [errorKey]: undefined } : held));
  };
  const setStart = (start: string) => setValues((held) => withStart(held, start, editing));
  const setSharing = (own: CalendarSharing | null) => {
    set("ownSharing", own);
    setSharingTouched(true);
  };

  function cancel() {
    if (!dirty) {
      router.back();
      return;
    }
    Alert.alert("Leave without saving?", "Your changes to this event will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ]);
  }

  async function finish(result: { ok: true } | { ok: false; message: string }) {
    setSaving(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    publishEventChange("saved");
    back();
  }

  async function add() {
    const found = newEventErrors(values);
    setErrors(found);
    if (hasErrors(found)) return;
    setSaving(true);
    setFailure(null);
    await finish(await backend.addEvent(viewer, group, newEventRow(values, group.groupId, zone)));
  }

  async function saveEvery() {
    if (!event || !loadedAt) return;
    const found = editEventErrors(values, moved);
    setErrors(found);
    if (hasErrors(found)) return;
    setSaving(true);
    setFailure(null);
    const seriesStart = occurrence ? isoToLocalInput(event.start_time, zone) : null;
    await finish(
      await backend.saveEvent(viewer, group.groupId, event.id, eventUpdate(event, values, loadedAt, zone, sharingTouched, seriesStart)),
    );
  }

  async function saveDate() {
    if (!event || !occurrence) return;
    setSaving(true);
    setFailure(null);
    await finish(await backend.saveEventDate(viewer, dateOnlyRow(event, occurrence, values, group.groupId)));
  }

  function save() {
    if (pending) return;
    if (!event) return void add();
    if (!series || !occurrence) return void saveEvery();
    const found = editEventErrors(values, true);
    setErrors(found);
    if (hasErrors(found)) return;
    const left = everyDateOnlyChanges(event, values, initial, sharingTouched)
      ? " Changes to the time, who can see who’s coming, online meeting, reminder, calendar subscriptions or head counts are saved only for every date."
      : "";
    showActionSheet(
      {
        title: "Repeating event",
        message: `You’re editing the date ${formatEventDate(occurrence, zone)}. Save your changes for this date only, or for every date.${left}`,
        options: ["This date only", "Every date", "Cancel"],
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) void saveDate();
        else if (index === 1) void saveEvery();
      },
    );
  }

  const asDate = (local: string) => new Date(localToUTCISO(local, zone));
  const fromDate = (picked: Date) => isoToLocalInput(picked.toISOString(), zone);
  const hasMeetingText = !!(values.meetingUrl.trim() || values.meetingId.trim());

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
        <Stack.Toolbar.Button disabled={pending} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={pending} onPress={save}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {editing ? null : (
          <Text variant="callout" color={colors.muted}>
            {`Posting to ${group.name}`}
          </Text>
        )}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="event-save-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          <Field
            label="Title"
            value={values.title}
            onChangeText={(text) => set("title", text)}
            error={errors.title}
            editable={!saving}
            testID="event-title"
          />
          <Field
            label="Description"
            value={values.description}
            onChangeText={(text) => set("description", text)}
            editable={!saving}
            multiline
            testID="event-description"
          />
          <Field
            label="Location"
            value={values.location}
            onChangeText={(text) => set("location", text)}
            editable={!saving}
            textContentType="fullStreetAddress"
            testID="event-location"
          />
        </Card>

        <Card>
          {/* The pickers show and set the church's clock, so the values are the event's own wall-clock times. */}
          <AdaptiveRow style={styles.picker}>
            <Text variant="bodyStrong" style={adaptiveText}>
              Start time
            </Text>
            <DatePicker
              testID="event-start"
              accessibilityLabel="Start time"
              value={asDate(values.start)}
              mode="datetime"
              display="compact"
              timeZoneName={zone}
              disabled={saving}
              onValueChange={(_e, picked) => setStart(fromDate(picked))}
            />
          </AdaptiveRow>
          <AdaptiveRow style={styles.picker}>
            <Text variant="bodyStrong" style={adaptiveText}>
              End time
            </Text>
            <DatePicker
              testID="event-end"
              accessibilityLabel="End time"
              value={asDate(values.end || values.start)}
              mode="datetime"
              display="compact"
              timeZoneName={zone}
              disabled={saving}
              onValueChange={(_e, picked) => set("end", fromDate(picked))}
            />
          </AdaptiveRow>
          {errors.end_time ? (
            <Text variant="caption" color={colors.danger} accessibilityRole="alert">
              {errors.end_time}
            </Text>
          ) : null}
          <Text variant="caption" color={colors.muted}>
            {`Times are in ${zoneName(zone)}.`}
          </Text>
        </Card>

        <Card>
          <SwitchRow label="Ask for RSVPs" value={values.rsvp} onChange={(on) => set("rsvp", on)} disabled={saving} />
          {values.rsvp && !moved ? (
            <View style={styles.showAttendees}>
              <SwitchRow
                label={curly(SHOW_ATTENDEES_LABEL)}
                detail={SHOW_ATTENDEES_HELP}
                value={values.showAttendees}
                onChange={(on) => set("showAttendees", on)}
                disabled={saving}
                testID="event-show-attendees"
              />
            </View>
          ) : null}
          {values.rsvp && !moved ? (
            <HeadCountFields value={values.headCounts} onChange={(next) => set("headCounts", next)} disabled={saving} />
          ) : null}
        </Card>

        {/* Kept on the series, so the form for a moved date only says where to find them. */}
        {event && !moved ? (
          <CoHosts
            viewer={viewer}
            groupId={group.groupId}
            eventId={event.id}
            canChange={canDelete}
            disabled={saving}
            onBusyChange={setCoHostPending}
          />
        ) : null}
        {moved ? (
          <Text variant="callout" color={colors.muted}>
            {WHOLE_EVENT_LINE}
          </Text>
        ) : null}

        {!moved ? (
          <RowGroup>
            <Row
              label="Send a reminder"
              detail={reminderLabel(values.reminderDays)}
              disabled={saving}
              onPress={() => choose("Send a reminder", REMINDER_LABELS, (days) => set("reminderDays", Number(days)))}
              testID="event-reminder"
            />
          </RowGroup>
        ) : null}
        {!moved && !settings.reminders.enabled ? (
          <Text variant="caption" color={colors.muted}>
            Event reminders are off for this group.
          </Text>
        ) : null}

        {editing ? null : (
          <Card>
            <SwitchRow
              label="Repeats"
              detail="Repeat this event on a schedule."
              value={values.repeats}
              onChange={(on) => set("repeats", on)}
              disabled={saving}
            />
            {values.repeats ? (
              <>
                <RowGroup>
                  <Row
                    label="How often"
                    detail={RECURRENCE_LABELS[values.frequency]}
                    disabled={saving}
                    onPress={() => choose<RecurrenceFrequency>("How often", RECURRENCE_LABELS, (v) => set("frequency", v))}
                    testID="event-frequency"
                  />
                  <Row
                    label="Ends"
                    detail={END_MODE_LABELS[values.endMode]}
                    disabled={saving}
                    onPress={() =>
                      choose<RecurrenceEndMode>("Ends", END_MODE_LABELS, (mode) => {
                        set("endMode", mode);
                        // The picker always holds a date, so it starts at the first event's.
                        if (mode === "until") setValues((held) => (held.until ? held : { ...held, until: held.start }));
                      })
                    }
                    testID="event-ends"
                  />
                </RowGroup>
                {values.endMode === "count" ? (
                  <Field
                    label="Number of times"
                    value={values.count}
                    onChangeText={(text) => set("count", text)}
                    keyboardType="number-pad"
                    error={errors.recurrence_count}
                    editable={!saving}
                    testID="event-count"
                  />
                ) : null}
                {values.endMode === "until" && values.until ? (
                  <>
                    <AdaptiveRow style={styles.picker}>
                      <Text variant="bodyStrong" style={adaptiveText}>
                        Repeat until
                      </Text>
                      <DatePicker
                        testID="event-until"
                        accessibilityLabel="Repeat until"
                        value={asDate(values.until)}
                        mode="datetime"
                        display="compact"
                        timeZoneName={zone}
                        disabled={saving}
                        onValueChange={(_e, picked) => set("until", fromDate(picked))}
                      />
                    </AdaptiveRow>
                    {errors.recurrence_until ? (
                      <Text variant="caption" color={colors.danger} accessibilityRole="alert">
                        {errors.recurrence_until}
                      </Text>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </Card>
        )}

        {/* A date moved on its own shows its series' meeting, so only the series' is edited. */}
        {!moved ? (
          <Card>
            <Text variant="heading">Online meeting</Text>
            <Text variant="callout" color={colors.muted}>
              {meetingIntro(repeating, values.showOnHome)}
            </Text>
            <Field
              label="Meeting link"
              value={values.meetingUrl}
              onChangeText={(text) => set("meetingUrl", text)}
              placeholder="https://…"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              error={errors.meeting_url}
              hint="Paste the invite link if you have one, so members can join with one tap. Otherwise, enter the meeting ID and passcode."
              editable={!saving}
              testID="event-meeting-url"
            />
            <Field label="Meeting ID" value={values.meetingId} onChangeText={(text) => set("meetingId", text)} editable={!saving} />
            <Field label="Passcode" value={values.passcode} onChangeText={(text) => set("passcode", text)} editable={!saving} />
            {hasMeetingText ? (
              <>
                <SwitchRow
                  label="Show the Join button on Home"
                  value={values.showOnHome}
                  onChange={(on) => set("showOnHome", on)}
                  disabled={saving}
                />
                <RowGroup>
                  <Row
                    label="Join opens before start"
                    detail={LEAD_LABELS[values.leadMinutes] ?? `${values.leadMinutes} minutes`}
                    disabled={saving}
                    onPress={() =>
                      choose(
                        "Join opens before start",
                        Object.fromEntries(LEAD_OPTIONS.map((v) => [v, LEAD_LABELS[v]])) as Record<string, string>,
                        (v) => set("leadMinutes", v),
                      )
                    }
                  />
                </RowGroup>
              </>
            ) : null}
          </Card>
        ) : null}

        {!moved ? (
          <Card>
            <Text variant="heading">Calendar subscriptions</Text>
            <Text variant="callout" color={colors.muted}>
              {`What members’ calendar apps get for ${repeating ? "every date of this event" : "this event"}. Anything left out is replaced by a link to the event page.`}
            </Text>
            {values.ownSharing === null ? (
              <>
                <Text variant="body">
                  {`Using the group’s settings${settings.sharing ? `: ${sharingSummary(settings.sharing)}` : "."}`}
                </Text>
                <Text variant="callout" color={colors.muted}>
                  A leader sets the group’s settings under Group settings → Details.
                </Text>
                <Button
                  kind="secondary"
                  label="Choose for this event"
                  disabled={saving}
                  onPress={() => setSharing(settings.sharing ?? SHARE_ALL)}
                />
              </>
            ) : (
              <>
                {SHARING_ROWS.map((row) => (
                  <SwitchRow
                    key={row.key}
                    label={row.label}
                    detail={row.description}
                    value={values.ownSharing![row.key]}
                    onChange={(on) => setSharing({ ...values.ownSharing!, [row.key]: on })}
                    disabled={saving}
                  />
                ))}
                <Button kind="secondary" label="Use the group’s settings" disabled={saving} onPress={() => setSharing(null)} />
              </>
            )}
          </Card>
        ) : null}
        <View style={styles.end} />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  picker: { gap: space.sm, justifyContent: "space-between" },
  showAttendees: { minHeight: 48, justifyContent: "center" },
  end: { height: space.lg },
});
