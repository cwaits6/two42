import { randomUUID } from "expo-crypto";
import { Stack, useLocalSearchParams, useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, TextInput, View, type ScrollViewInstance } from "react-native";

import type { EditableEvent } from "@/data/eventColumns";
import { ReadError, type WriteResult } from "@/data/backend";
import { readEventCopy, saveCopiedParts, type EventCopySource } from "@/data/eventCopy";
import type { EventFormSettings, EventQuestionsRead } from "@/data/eventWrites";
import type { GroupMembership, Viewer } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import type { CroppedPhoto } from "@/screens/pickPhoto";
import { backend } from "@/services";
import { SHOW_ATTENDEES_HELP, SHOW_ATTENDEES_LABEL } from "@/shared/attendees";
import { SHOW_AS_HOST_HELP, SHOW_AS_HOST_LABEL, WHOLE_EVENT_LINE } from "@/shared/coHosts";
import { SHARE_ALL, sharingSummary, type CalendarSharing } from "@/shared/calendarSharing";
import { copyContactChoices, copyEnd, itemsToAdd, NOT_ALL_COPIED } from "@/shared/copyEvent";
import { coverChange, coverDraftOf, coverOf, type CoverChange, type CoverDraft } from "@/shared/coverPhoto";
import { failureMessage } from "@/shared/errorCopy";
import { chosenContact, gettingThereChange, NO_GETTING_THERE, type ContactPerson, type GettingThereValues } from "@/shared/gettingThere";
import { chatShown, EVENT_CHAT_HELP, EVENT_CHAT_LABEL, EVENT_CHAT_NEEDS_NAMES, EVENT_CHAT_OFF_HELP } from "@/shared/eventChat";
import { REMINDER_DAYS, reminderLabel, REPLY_BY_REMINDER_HELP } from "@/shared/eventReminders";
import { zoneName } from "@/shared/eventTimes";
import { LEAD_LABELS, LEAD_OPTIONS, meetingIntro } from "@/shared/meetingFields";
import { questionErrors, QUESTIONS_TITLE, questionsChanged, stillEmpty } from "@/shared/questions";
import { occurrenceEndTime } from "@/shared/recurrence";
import { EVERY_LABEL, everyNumber, repeatsLine } from "@/shared/repeatEvery";
import { KEEP_EDITING, needsQuestion, SAVE_CHANGES, resentFacts, SAVED_NOT_ALL_TOLD, sentFacts, TELL_QUESTION, type SentFacts, type TellQuestion } from "@/shared/tell";
import { TELL_GROUP_LABEL, tellGroupHelp, tellGroupShown, tellGroupStartsOn } from "@/shared/tellGroup";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { dayKey, formatEventDate, isoToLocalInput, localToUTCISO } from "@/shared/zone";
import { themedStyles } from "@/theme/themedStyles";
import { fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { showDialog } from "@/ui/dialog";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { canManageCalendar } from "./canManageCalendar";
import { ChooseDay } from "./ChooseDay";
import { CoHosts, HeldCoHosts } from "./CoHosts";
import { CopiedItems } from "./CopiedItems";
import { leaveCopyNotice } from "./copyNotice";
import { CoverPhotoField } from "./CoverPhotoField";
import { curly } from "./curly";
import { publishEventChange } from "./eventChanges";
import {
  chatForm,
  copyEventValues,
  dateOnlyUpdate,
  editEventErrors,
  editEventValues,
  END_MODE_LABELS,
  eventUpdate,
  gettingThereOf,
  everyDateOnlyChanges,
  everyDateOnlyLine,
  isSeries,
  loadedTimes,
  newEventErrors,
  newEventRow,
  newEventValues,
  RECURRENCE_LABELS,
  type EventFormErrors,
  type EventFormValues,
  type EventUpdate,
  type NewEvent,
  type RecurrenceEndMode,
  type RecurrenceFrequency,
  withCopiedEnd,
  withCopiedStart,
  withStart,
} from "./eventFormRows";
import { GettingThereFields } from "./GettingThereFields";
import { HeadCountFields } from "./HeadCountFields";
import { LocationField } from "./LocationField";
import { QuestionsSection } from "./QuestionsSection";
import { SpotFields } from "./SpotFields";
import { useTellSheet } from "./TellSheet";

/** A checked save of an event or one date of it. */
type Plan = {
  /** The day, when only one date of a repeating event is saved. */
  date: string | null;
  before: Pick<EditableEvent, "start_time" | "end_time" | "location">;
  change: EventUpdate;
  asksQuestions: boolean;
  /** What to do with the cover photo, which belongs to the whole event; null when this save leaves it alone. */
  cover: CoverChange<CroppedPhoto> | null;
  /** What failed, in the words of failureMessage(). */
  failed: string;
  /** Saves it and tells nobody. */
  silently: (change: EventUpdate) => Promise<WriteResult>;
};

const NO_QUESTIONS: EventQuestionsRead = { asked: [], answeredIds: [] };

const pickValues = ({ parking, entrance, accessibility }: Pick<GettingThereValues, "parking" | "entrance" | "accessibility">) => ({
  parking,
  entrance,
  accessibility,
});

/** The event's questions, or the reference their failed read was logged under: the rest of the form still opens. */
async function readQuestions(viewer: Viewer, eventId: string): Promise<EventQuestionsRead | { reference: string }> {
  try {
    return await backend.eventQuestions(viewer, eventId);
  } catch (error) {
    if (error instanceof ReadError) return { reference: error.reference };
    throw error;
  }
}

const SHARING_ROWS: { key: keyof CalendarSharing; label: string; description: string }[] = [
  { key: "joinDetails", label: "Join details", description: "The meeting link, ID and passcode." },
  { key: "notes", label: "Notes", description: "The description." },
  { key: "location", label: "Location", description: "Where the event is." },
];

/** Asks for one of `labels` in a native action sheet; `chosen` is the one in force. */
function choose<T extends string>(title: string, labels: Record<T, string>, chosen: string, onChosen: (value: T) => void) {
  const values = Object.keys(labels) as T[];
  showActionSheet(
    { title, options: [...values.map((v) => labels[v]), "Cancel"], cancelButtonIndex: values.length, selectedIndex: values.findIndex((v) => v === chosen) },
    (index) => {
      if (index < values.length) onChosen(values[index]);
    },
  );
}

/** The error each field clears once it is changed. */
const ERROR_KEYS: Partial<Record<keyof EventFormValues, keyof EventFormErrors>> = {
  title: "title",
  end: "end_time",
  every: "recurrence_interval",
  count: "recurrence_count",
  until: "recurrence_until",
  meetingUrl: "meeting_url",
};

/** The header, which the page scrolls under. */
const HEADER_ROOM = MIN_TARGET + space.xxl * 2;
const REMINDER_LABELS = Object.fromEntries(REMINDER_DAYS.map((days) => [String(days), reminderLabel(days)])) as Record<string, string>;

/** The number between two dates of a repeating event: a row with the field at its right, and its error under it. */
function EveryRow({
  value,
  onChangeText,
  error,
  disabled,
}: {
  value: string;
  onChangeText: (text: string) => void;
  error?: string;
  disabled: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <>
      <Row
        label={EVERY_LABEL}
        trailing={
          <TextInput
            accessibilityLabel={EVERY_LABEL}
            accessibilityHint={error}
            value={value}
            onChangeText={onChangeText}
            keyboardType="number-pad"
            maxLength={3}
            selectTextOnFocus
            editable={!disabled}
            style={[styles.every, !!error && styles.everyInvalid]}
            testID="event-every"
          />
        }
      />
      {error ? (
        <View style={styles.everyError}>
          <Text variant="caption" color={colors.danger} accessibilityRole="alert" testID="event-every-error">
            {error}
          </Text>
        </View>
      ) : null}
    </>
  );
}

/** An event's page from a form opened on the calendar of `routeGroupId`, which may show several groups. */
function eventPage(routeGroupId: string | undefined, groupId: string, eventId: string): string {
  const base = `/g/${routeGroupId ?? groupId}/calendar`;
  return !routeGroupId || groupId === routeGroupId ? `${base}/${eventId}` : `${base}/in/${groupId}/${eventId}`;
}

/**
 * Add event, or Edit event when `eventId` is given; `groupId` is the group the event belongs to. `copyOf` is the
 * event a new one starts from.
 */
export function EventFormScreen({
  groupId,
  eventId,
  copyOf,
  occurrence,
  date,
}: {
  groupId: string;
  eventId?: string;
  copyOf?: string;
  occurrence?: string | null;
  date?: string | null;
}) {
  const { viewer } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const { groupId: routeGroupId } = useLocalSearchParams<{ groupId: string }>();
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
      if (copyOf) {
        const copy = await readEventCopy(backend, viewer, groupId, { eventId: copyOf, occurrence: occurrence ?? null }, randomUUID);
        if (!copy) return "gone" as const;
        return {
          settings: copy.settings,
          event: null,
          questions: { asked: copy.questions, answeredIds: [] },
          messagesOn: copy.messagesOn,
          canDelete: true,
          there: null,
          contactChoices: copy.contactChoices,
          copy,
        };
      }
      if (eventId && (await backend.editIsCancelled(viewer, groupId, eventId, occurrence ?? null))) return "cancelled" as const;
      const [settings, event, questions, messagesOn] = await Promise.all([
        backend.eventFormSettings(viewer, groupId),
        eventId ? backend.eventForEdit(viewer, groupId, eventId) : Promise.resolve(null),
        eventId ? readQuestions(viewer, eventId) : NO_QUESTIONS,
        // A failed read hides the chat setting, and the save leaves the stored choice as it is.
        backend.messagesEnabled(viewer).catch(() => false),
      ]);
      const rootId = event ? (event.series_id ?? event.id) : null;
      const [there, contactChoices] = await Promise.all([
        event && rootId ? backend.eventGettingThere(viewer, groupId, rootId, dayKey(occurrence ?? event.series_occurrence_date ?? event.start_time, viewer.timeZone)) : null,
        // Without the choices the form still opens, and a save leaves the contact as it is.
        backend.eventContactChoices(viewer, groupId, rootId).catch((error: unknown) => {
          if (error instanceof ReadError) return null;
          throw error;
        }),
      ]);
      return { settings, event, questions, messagesOn, canDelete: access.canDelete, there, contactChoices, copy: null };
    },
    [groupId, eventId ?? "", copyOf ?? "", occurrence ?? "", manages, !!group],
    eventId ? "/g/[groupId]/calendar/[id]/edit" : "/g/[groupId]/calendar/new",
  );

  // Only a restore opens a cancelled event to edits, and that is on its page.
  const isCancelled = state.status === "ready" && state.data === "cancelled";
  useEffect(() => {
    if (!isCancelled || !eventId) return;
    const page = eventPage(routeGroupId, groupId, eventId);
    router.dismissTo((occurrence ? `${page}?occurrence=${encodeURIComponent(occurrence)}` : page) as Href);
    // The page beneath may have been read before the cancel.
    publishEventChange("marked");
  }, [isCancelled, eventId, groupId, routeGroupId, occurrence, router]);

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
  if (state.status === "loading" || isCancelled) return waiting(<Loading rows={4} label="Loading the form" />);
  if (state.status === "failed") return waiting(<Failed what="the event" reference={state.reference} onRetry={reload} />);
  const loaded = state.data;
  if (!loaded || loaded === "cancelled") return waiting(<Empty message={refused} />);
  if (loaded === "gone" || (eventId && !loaded.event)) return waiting(<Empty message="This event isn’t on the calendar any more." />);
  // A date of a series is edited from its series' row; any other row ignores the date it was opened for.
  const forDate = loaded.event && isSeries(loaded.event) ? (occurrence ?? null) : null;
  return (
    <EventFormBody
      key={`${groupId}|${eventId ?? `new ${copyOf ?? ""}`}|${forDate ?? ""}`}
      title={title}
      group={group}
      settings={loaded.settings}
      event={loaded.event}
      copy={loaded.copy}
      questions={loaded.questions}
      there={loaded.there ? { ...pickValues(loaded.there), contact_profile_id: loaded.there.contactId } : NO_GETTING_THERE}
      contactChoices={loaded.contactChoices}
      canDelete={loaded.canDelete}
      messagesOn={loaded.messagesOn}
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
  copy,
  questions: loadedQuestions,
  there,
  contactChoices: loadedChoices,
  canDelete,
  messagesOn,
  occurrence,
  date,
}: {
  title: string;
  group: GroupMembership;
  settings: EventFormSettings;
  event: EditableEvent | null;
  /** What a new event starts from; null on any other form. */
  copy: EventCopySource | null;
  questions: EventQuestionsRead | { reference: string };
  /** "Getting there" as stored on the event or its series. */
  there: GettingThereValues;
  /** Who can be the contact on the day; null when they couldn't be read. */
  contactChoices: ContactPerson[] | null;
  /** Whether the viewer changes the event's co-hosts; a co-host doesn't. */
  canDelete: boolean;
  messagesOn: boolean;
  occurrence: string | null;
  date: string | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer } = useGroup();
  const zone = viewer.timeZone;
  const router = useRouter();
  const navigation = useNavigation();
  const back = useBackWhileOpen();
  const { groupId: routeGroupId } = useLocalSearchParams<{ groupId: string }>();
  const [loadedAt] = useState(() => (event ? loadedTimes(event, occurrence, zone) : null));
  // Made here, so adding again after a dropped connection doesn't add a second event.
  const [newId] = useState(randomUUID);
  // The questions as last read, which a save or an answer since may have changed.
  const [asked, setAsked] = useState(loadedQuestions);
  // A failed save may still have landed, so the next one sends the questions even if they look unchanged.
  const [unsure, setUnsure] = useState(false);
  const [emptyQuestions, setEmptyQuestions] = useState<Record<string, string>>({});
  const [initial, setInitial] = useState<EventFormValues>(() =>
    event && loadedAt
      ? editEventValues(event, loadedAt, settings.sharing, zone, "asked" in loadedQuestions ? loadedQuestions.asked : [], there)
      : copy
        ? copyEventValues(copy, zone)
        : newEventValues(zone, settings.reminders, date),
  );
  const [values, setValues] = useState(initial);
  // What is stored, which a save that went on to fail has already changed.
  const [storedThere, setStoredThere] = useState(there);
  const [hostChoices, setContactChoices] = useState(loadedChoices);
  // A copy's co-hosts, held until it is saved.
  const [coHosts, setCoHosts] = useState(copy?.coHosts ?? []);
  const contactChoices = copy && hostChoices ? copyContactChoices(hostChoices, coHosts) : hostChoices;
  // The columns a failed save sent, which may be stored all the same.
  const [unsureThere, setUnsureThere] = useState<(keyof GettingThereValues)[]>([]);
  const [storedCover, setStoredCover] = useState(() => coverOf(event));
  // A copied photo is held as one just picked, so saving stores it as the new event's own file.
  const [firstCover] = useState((): CoverDraft<CroppedPhoto> =>
    copy?.cover
      ? { photo: { picked: copy.cover.photo, shape: copy.cover.shape }, description: copy.cover.description }
      : coverDraftOf<CroppedPhoto>(storedCover),
  );
  const [cover, setCover] = useState(firstCover);
  // A failed save of the photo's words may still have landed, so the next one sends them even if they look unchanged.
  const [unsureCover, setUnsureCover] = useState(false);
  // Whether the host chose a contact that isn't stored yet. A ref: a reread finishes after later choices.
  const contactChosen = useRef(false);
  const [sharingTouched, setSharingTouched] = useState(false);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [saving, setSaving] = useState(false);
  // The start can pass while the form is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const scroller = useRef<ScrollViewInstance>(null);
  const detailsTop = useRef(0);
  const timesTop = useRef(0);
  const repeatsTop = useRef(0);
  const [failure, setFailure] = useState<string | null>(null);
  // An object, so the same words are read again when Save is refused again.
  const [refused, setRefused] = useState<{ words: string } | null>(null);
  // A time or place a failed save sent may be stored all the same, so it is sent again, changed back or not.
  const [sent, setSent] = useState<SentFacts>([]);
  // The same for the maker's choice of whether they show as a host.
  const [hostSent, setHostSent] = useState(false);
  const tellSheet = useTellSheet(viewer);
  const [coHostPending, setCoHostPending] = useState(false);
  const pending = saving || coHostPending;
  // A save before the picked photo reaches the crop step would leave it out.
  const [pickingCover, setPickingCover] = useState(false);
  const coverChanged = copy
    ? cover.photo !== firstCover.photo || cover.description !== firstCover.description
    : coverChange(cover, storedCover).kind !== "none";
  const coHostsChanged = !!copy && coHosts.map((h) => h.id).join() !== copy.coHosts.map((h) => h.id).join();
  const dirty = coverChanged || coHostsChanged || JSON.stringify(values) !== JSON.stringify(initial);

  // A swipe down would close the sheet without asking; with changes to lose, only Cancel closes it.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !dirty && !pending });
  }, [navigation, dirty, pending]);

  const editing = !!event;
  const series = !!event && isSeries(event);
  const moved = !!event?.series_id;
  const repeating = editing ? series : values.repeats;
  // Only the person who made the event chooses whether they show as a host, and on the whole event.
  const hasHostSwitch = event ? !moved && !!event.created_by && event.created_by === viewer.userId : true;
  const chatOffered = chatShown(chatForm(values, { messagesOn, repeats: repeating, oneDate: moved }));
  const chatOn = values.chat && values.showAttendees;
  const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) => {
    setValues((held) => ({ ...held, [key]: value }));
    const errorKey = ERROR_KEYS[key];
    if (errorKey) setErrors((held) => (held[errorKey] ? { ...held, [errorKey]: undefined } : held));
  };
  const changeThere = (change: Partial<EventFormValues>) => {
    if (change.contactId !== undefined) contactChosen.current = change.contactId !== storedThere.contact_profile_id;
    setValues((held) => ({ ...held, ...change }));
  };
  const setStart = (start: string) => setValues((held) => withStart(held, start, editing));
  const setCopiedStart = (change: Partial<{ date: string; clock: string }>) => {
    setValues((held) => withCopiedStart(held, change));
    if (change.date) setErrors((held) => ({ ...held, start_time: undefined, end_time: undefined }));
  };
  const setCopiedEnd = (change: Partial<{ date: string; clock: string }>) => {
    setValues((held) => withCopiedEnd(held, change));
    setErrors((held) => ({ ...held, end_time: undefined }));
  };
  const changeCoHosts = (next: typeof coHosts) => {
    setCoHosts(next);
    const choices = copyContactChoices(hostChoices ?? [], next);
    setValues((held) => ({ ...held, contactId: chosenContact(held.contactId, choices) }));
  };
  const setSharing = (own: CalendarSharing | null) => {
    set("ownSharing", own);
    setSharingTouched(true);
  };

  /** Reads the questions again and shows them in place of the form's own. */
  async function rereadQuestions() {
    if (!event) return;
    const read = await readQuestions(viewer, event.id);
    setAsked(read);
    if (!("asked" in read)) return;
    setUnsure(false);
    setInitial((held) => ({ ...held, questions: read.asked }));
    setValues((held) => ({ ...held, questions: read.asked }));
    setEmptyQuestions({});
  }

  async function deleteAnswered(id: string) {
    if (!event || pending) return;
    setSaving(true);
    setFailure(null);
    const result = await backend.deleteEventQuestion(viewer, event.id, id);
    if (result.ok) {
      const without = (held: EventFormValues) => ({ ...held, questions: held.questions.filter((q) => q.id !== id) });
      setInitial(without);
      setValues(without);
      setAsked((held) => ("asked" in held ? { ...held, asked: held.asked.filter((q) => q.id !== id) } : held));
      publishEventChange("saved");
    } else {
      // Another host may have deleted it already.
      await rereadQuestions();
      showDialog("Not deleted", result.message);
    }
    setSaving(false);
  }

  /** What stops the questions from saving; a moved date and an event without RSVPs save none. */
  function checkQuestions(): Record<string, string> {
    const empty = values.rsvp && !moved ? questionErrors(values.questions) : {};
    setEmptyQuestions(empty);
    return empty;
  }

  /** Whether anything found stops the save, which TalkBack then hears: the fields can be far from Save. */
  function isRefused(found: EventFormErrors, empty: Record<string, string> = {}): boolean {
    const words = [...new Set([...Object.values(found), ...Object.values(empty)].filter(Boolean))].join(" ");
    setRefused(words ? { words } : null);
    return words !== "";
  }

  /** Stores changed questions; null once done, or the refusal, and then nothing else saves. */
  async function saveQuestions(): Promise<{ ok: false; message: string; stale?: boolean } | null> {
    if (!event || moved || !values.rsvp) return null;
    // Changes that can't be checked against what is stored stay on the form.
    if (!("asked" in asked)) {
      const changed = unsure || questionsChanged(values.questions, initial.questions);
      return changed ? { ok: false, message: failureMessage("save the event") } : null;
    }
    if (!unsure && !questionsChanged(values.questions, asked.asked)) return null;
    const saved = values.questions;
    const result = await backend.saveEventQuestions(viewer, event.id, saved, asked.asked);
    setUnsure(!result.ok);
    if (result.ok) {
      setAsked({ ...asked, asked: saved });
      setInitial((held) => ({ ...held, questions: saved }));
      return null;
    }
    if (result.stale) await rereadQuestions();
    return result;
  }

  /** Reads the hosts and the stored contact again; a co-host added or removed changes both. A failed read keeps what is held. */
  async function rereadContact() {
    if (!event) return;
    const rootId = event.series_id ?? event.id;
    const day = dayKey(occurrence ?? event.series_occurrence_date ?? event.start_time, zone);
    const [choices, found] = await Promise.all([
      backend.eventContactChoices(viewer, group.groupId, rootId).catch(() => null),
      backend.eventGettingThere(viewer, group.groupId, rootId, day).catch(() => null),
    ]);
    if (choices) setContactChoices(choices);
    if (!found) return;
    // A contact the host didn't choose follows the new read, so a save doesn't write it over someone else's choice.
    const follow = (held: EventFormValues) => ({ ...held, contactId: found.contactId });
    if (!contactChosen.current) setValues(follow);
    setInitial(follow);
    setStoredThere((held) => ({ ...held, contact_profile_id: found.contactId }));
  }

  /** Stores changed "Getting there" on the whole event; null once done, or the refusal, and then nothing else saves. */
  async function saveThere(): Promise<{ ok: false; message: string } | null> {
    if (!event) return null;
    const change = gettingThereChange(
      gettingThereOf(values, contactChoices, storedThere.contact_profile_id),
      storedThere,
      unsureThere,
    );
    if (Object.keys(change).length === 0) return null;
    const result = await backend.saveGettingThere(viewer, group.groupId, event.series_id ?? event.id, change);
    if (!result.ok) {
      setUnsureThere(Object.keys(change) as (keyof GettingThereValues)[]);
      // The contact may have stopped being a host since the form was read.
      if ("contact_profile_id" in change) await rereadContact();
      return result;
    }
    setStoredThere((held) => ({ ...held, ...change }));
    setUnsureThere([]);
    contactChosen.current = false;
    return null;
  }

  /** Stores the photo's words when they are all that changed about it; null once done, or the refusal, and then nothing else saves. */
  async function saveCoverWords(change: Plan["cover"]): Promise<{ ok: false; message: string; stale?: boolean } | null> {
    if (!event || !storedCover || !(change?.kind === "description" || (change?.kind === "none" && unsureCover))) return null;
    const description = cover.description.trim() || null;
    const result = await backend.describeCoverPhoto(viewer, group.groupId, event.id, storedCover.url, description);
    setUnsureCover(!result.ok);
    if (result.ok) {
      setStoredCover({ ...storedCover, description });
      return null;
    }
    // Another host may have changed the photo since; the form then shows theirs, or no save could ever work.
    const found = await backend.eventForEdit(viewer, group.groupId, event.id).catch(() => null);
    const theirs = coverOf(found);
    if (found && theirs?.url !== storedCover.url) {
      setStoredCover(theirs);
      setCover(coverDraftOf<CroppedPhoto>(theirs));
      setUnsureCover(false);
      return { ...result, stale: true };
    }
    return result;
  }

  /** Stores or removes the photo once the event is saved; what to say when it didn't work, and the event then has the photo it had. */
  async function saveCover(change: Plan["cover"], rootId: string): Promise<string | null> {
    if (change?.kind !== "photo" && change?.kind !== "remove") return null;
    const result =
      change.kind === "photo"
        ? await backend.saveCoverPhoto(viewer, group.groupId, rootId, { jpeg: change.picked.jpeg, shape: change.shape }, change.description)
        : await backend.removeCoverPhoto(viewer, group.groupId, rootId);
    return result.ok ? null : result.message;
  }

  function cancel() {
    if (!dirty) {
      router.back();
      return;
    }
    showDialog("Leave without saving?", "Your changes to this event will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ]);
  }

  function close() {
    publishEventChange("saved");
    back();
  }

  /** The event is saved: closes the form, first saying what else didn't work. */
  function closeSaying(...problems: (string | null)[]) {
    const said = problems.filter(Boolean).join(" ");
    if (!said) return close();
    showDialog(curly(said), undefined, [{ text: "OK", onPress: close }], { cancelable: false });
  }

  async function finish(result: { ok: true } | { ok: false; message: string }, change: Plan["cover"], rootId: string) {
    // Who may store the photo is read from the event, so the event comes first.
    const coverFailure = result.ok ? await saveCover(change, rootId) : null;
    setSaving(false);
    if (result.ok) closeSaying(coverFailure);
    else setFailure(result.message);
  }

  const tellGroupAt = (at: number) =>
    tellGroupShown({
      choice: values.tellGroup,
      startsOn: tellGroupStartsOn({ repeats: values.repeats, frequency: values.frequency, interval: everyNumber(values.every) }),
      startPassed: values.start !== "" && !(new Date(localToUTCISO(values.start, zone)).getTime() > at),
    });
  const tellGroup = tellGroupAt(now);

  /** The copy is saved: stores what it holds beside the event itself, then opens its page, which says what didn't work. */
  async function finishCopy(source: EventCopySource, row: Omit<NewEvent, "id">) {
    const contactId = chosenContact(values.contactId, contactChoices ?? []);
    const copied = await saveCopiedParts(backend, viewer, group.groupId, newId, {
      coHostIds: coHosts.map((h) => h.id),
      contactId: contactId && !chosenContact(contactId, hostChoices ?? []) ? contactId : null,
      membersAddItems: source.membersAddItems,
      items: itemsToAdd({ ...source.event, ...row }, source.items, zone, new Date()),
      itemsLater: (rest) => itemsToAdd({ ...source.event, ...row }, rest, zone, new Date()),
    });
    const coverFailure = await saveCover(coverChange(cover, null), newId);
    const said = [copied ? null : NOT_ALL_COPIED, coverFailure].filter(Boolean).join(" ");
    if (said) leaveCopyNotice(newId, said);
    setSaving(false);
    publishEventChange("saved");
    // The host may have left the form while it saved.
    if (navigation.isFocused()) router.replace(eventPage(routeGroupId, group.groupId, newId) as Href);
  }

  async function add() {
    const found = newEventErrors(values, zone);
    setErrors(found);
    const emptyFields = checkQuestions();
    // A copy starts with no dates, and the host who missed one is likely far below it.
    const missed = found.start_time ? timesTop : found.recurrence_until ? repeatsTop : null;
    if (missed) scroller.current?.scrollTo({ y: Math.max(0, missed.current - HEADER_ROOM), animated: true });
    if (isRefused(found, emptyFields)) return;
    setSaving(true);
    setFailure(null);
    const row = { ...newEventRow(values, group.groupId, zone, messagesOn, hostChoices), id: newId };
    const result = await backend.addEvent(
      viewer,
      group,
      row,
      values.rsvp ? values.questions : [],
      // The server refuses a start that has passed as well.
      tellGroupAt(Date.now()).on,
    );
    if (copy && result.ok) await finishCopy(copy, row);
    else await finish(result, coverChange(cover, null), newId);
  }

  /** Keeps what a failed save sent, so the next save sends it again. */
  function holdSent(ok: boolean, change: EventUpdate) {
    setSent((held) => (ok ? [] : sentFacts(held, change)));
    setHostSent((held) => !ok && (held || "show_maker_as_host" in change));
  }

  /** Saves a checked form, first asking whether to tell people when it moves the event or its place and there is someone to tell. */
  async function submit(plan: Plan) {
    if (!event) return;
    setSaving(true);
    setFailure(null);
    const change: EventUpdate = { ...resentFacts(plan.before, sent), ...plan.change };
    const question: TellQuestion = { action: "change", eventId: event.id, date: plan.date, change };
    if (!(sent.length > 0 || needsQuestion(plan.before, change)) || (await backend.checkTell(viewer, question)) !== "ask") {
      const refusal = (await saveThere()) ?? (await saveCoverWords(plan.cover)) ?? (plan.asksQuestions ? await saveQuestions() : null);
      const result = refusal ?? (await plan.silently(change));
      if (!refusal) holdSent(result.ok, change);
      await finish(result, plan.cover, event.id);
      return;
    }
    setSaving(false);
    tellSheet.ask({
      title: TELL_QUESTION,
      question,
      check: "ask",
      confirm: SAVE_CHANGES,
      running: "Saving…",
      keep: KEEP_EDITING,
      async run(tell) {
        setFailure(null);
        const failed = failureMessage(plan.failed);
        const refusal: { ok: false; message: string; stale?: boolean } | null =
          (await saveThere()) ?? (await saveCoverWords(plan.cover)) ?? (plan.asksQuestions ? await saveQuestions() : null);
        const result = refusal ?? (tell ? await backend.actAndTell(viewer, question, tell, failed) : await plan.silently(change));
        if (!refusal) holdSent(result.ok, change);
        // Anything but a plain failure means the event changed since, so trying again from the sheet can't work.
        if (!result.ok) return result.message === failed && !(refusal && refusal.stale) ? { failure: failed } : { after: () => setFailure(result.message) };
        const notAllTold = "missed" in result && result.missed ? SAVED_NOT_ALL_TOLD : null;
        const coverFailure = await saveCover(plan.cover, event.id);
        return { after: () => closeSaying(notAllTold, coverFailure) };
      },
    });
  }

  async function saveEvery() {
    if (!event || !loadedAt) return;
    const seriesStart = occurrence ? isoToLocalInput(event.start_time, zone) : null;
    const found = editEventErrors(values, moved ? null : { event, loaded: loadedAt, zone, seriesStart });
    setErrors(found);
    const emptyFields = checkQuestions();
    if (isRefused(found, emptyFields)) return;
    const shownAsHost = hasHostSwitch ? initial.showAsHost : null;
    const change = eventUpdate(event, values, loadedAt, zone, sharingTouched, seriesStart, messagesOn, shownAsHost, hostSent);
    await submit({
      date: null,
      before: event,
      change,
      asksQuestions: true,
      cover: moved ? null : coverChange(cover, storedCover),
      failed: "save the event",
      silently: (saved) => backend.saveEvent(viewer, group.groupId, event.id, saved),
    });
  }

  async function saveDate() {
    if (!event || !occurrence) return;
    const date = dayKey(occurrence, zone);
    await submit({
      date,
      before: { start_time: occurrence, end_time: occurrenceEndTime(event, occurrence), location: event.location },
      change: dateOnlyUpdate(event, occurrence, values, zone),
      asksQuestions: false,
      cover: null,
      failed: "save this date",
      silently: (change) => backend.saveEventDate(viewer, event.id, date, change),
    });
  }

  function save() {
    if (pending || pickingCover) return;
    if (!event) return void add();
    if (!series || !occurrence) return void saveEvery();
    const found = editEventErrors(values, null);
    setErrors(found);
    if (isRefused(found)) return;
    const left = everyDateOnlyChanges(event, values, initial, sharingTouched, coverChanged) ? ` ${everyDateOnlyLine(hasHostSwitch)}` : "";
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

  useFormBack(pending ? stay : dirty ? cancel : null);
  useReadOutOnAndroid(failure);
  useReadOutOnAndroid(refused?.words ?? null, refused);

  const asDate = (local: string) => new Date(localToUTCISO(local, zone));
  const fromDate = (picked: Date) => isoToLocalInput(picked.toISOString(), zone);
  const clockTime = (local: string) => ({ date: local.slice(0, 10), clock: local.slice(11, 16) });
  const everyTyped = everyNumber(values.every);
  const repeatsWords = everyTyped === null ? null : repeatsLine(values.frequency, everyTyped);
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
        <Stack.Toolbar.Button variant="done" disabled={pending || pickingCover} onPress={save}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {tellSheet.sheet}
      <Screen scrollRef={scroller}>
        <FormTitle title={title} />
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
        <Card onLayout={(event) => (detailsTop.current = event.nativeEvent.layout.y)}>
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
          {moved ? null : <CoverPhotoField value={cover} onChange={setCover} stored={storedCover} disabled={pending} onPicking={setPickingCover} />}
          <LocationField
            value={values.location}
            onChangeText={(text) => set("location", text)}
            editable={!saving}
            page={scroller}
            // Puts the field at the top of the page, so the list under it is above the keyboard.
            onOpen={(top) => scroller.current?.scrollTo({ y: Math.max(0, detailsTop.current + top - HEADER_ROOM), animated: true })}
          />
          <GettingThereFields value={values} onChange={changeThere} choices={contactChoices} repeats={repeating || moved} disabled={saving} />
        </Card>

        <Card onLayout={(event) => (timesTop.current = event.nativeEvent.layout.y)}>
          {/* The pickers show and set the church's clock, so the values are the event's own wall-clock times. */}
          {values.copied && !values.start ? (
            <ChooseDay
              label="Start time"
              zone={zone}
              clock={values.copied.clock}
              onClock={(clock) => setCopiedStart({ clock })}
              onDay={(date) => setCopiedStart({ date })}
              disabled={saving}
              testID="event-start"
            />
          ) : (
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
                onValueChange={(_e, picked) => (values.copied ? setCopiedStart(clockTime(fromDate(picked))) : setStart(fromDate(picked)))}
              />
            </AdaptiveRow>
          )}
          {errors.start_time ? (
            <Text variant="caption" color={colors.danger} accessibilityRole="alert" testID="event-start-error">
              {errors.start_time}
            </Text>
          ) : null}
          {values.copied && !values.end ? (
            <ChooseDay
              label="End time"
              zone={zone}
              clock={copyEnd(values.copied).clock}
              onClock={(clock) => setCopiedEnd({ clock })}
              onDay={(date) => setCopiedEnd({ date })}
              disabled={saving}
              testID="event-end"
            />
          ) : (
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
                onValueChange={(_e, picked) => (values.copied ? setCopiedEnd(clockTime(fromDate(picked))) : set("end", fromDate(picked)))}
              />
            </AdaptiveRow>
          )}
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
          {chatOffered ? (
            <View style={styles.showAttendees}>
              <SwitchRow
                label={EVENT_CHAT_LABEL}
                detail={chatOn ? `${EVENT_CHAT_HELP} ${EVENT_CHAT_OFF_HELP}` : EVENT_CHAT_HELP}
                value={chatOn}
                onChange={(on) => set("chat", on)}
                disabled={saving || !values.showAttendees}
                testID="event-chat-switch"
              />
              {values.showAttendees ? null : (
                <Text variant="caption" testID="event-chat-needs-names">
                  {curly(EVENT_CHAT_NEEDS_NAMES)}
                </Text>
              )}
            </View>
          ) : null}
          {values.rsvp && !moved ? (
            <HeadCountFields value={values.headCounts} onChange={(next) => set("headCounts", next)} disabled={saving} />
          ) : null}
          {values.rsvp && !moved ? (
            <SpotFields
              value={values.spots}
              onChange={(next) => {
                set("spots", next);
                setErrors((held) => ({
                  ...held,
                  ...(next.limit !== values.spots.limit ? { spot_limit: undefined } : {}),
                  ...(next.replyBy !== values.spots.replyBy ? { reply_by: undefined } : {}),
                }));
              }}
              repeats={repeating}
              start={values.start}
              zone={zone}
              errors={errors}
              disabled={saving}
            />
          ) : null}
        </Card>

        {values.rsvp && !moved ? (
          "asked" in asked ? (
            <QuestionsSection
              questions={values.questions}
              onChange={(next) => {
                set("questions", next);
                setEmptyQuestions((held) => stillEmpty(held, next));
              }}
              foodNeeds={values.foodNeeds}
              onFoodNeedsChange={(on) => set("foodNeeds", on)}
              errors={emptyQuestions}
              stored={asked.asked}
              answeredIds={asked.answeredIds}
              onDeleteAnswered={(id) => void deleteAnswered(id)}
              disabled={saving}
            />
          ) : (
            <Failed what={QUESTIONS_TITLE.toLowerCase()} reference={asked.reference} onRetry={() => void rereadQuestions()} />
          )
        ) : null}

        {hasHostSwitch ? (
          <Card>
            <View style={styles.showAttendees}>
              <SwitchRow
                label={SHOW_AS_HOST_LABEL}
                detail={SHOW_AS_HOST_HELP}
                value={values.showAsHost}
                onChange={(on) => set("showAsHost", on)}
                disabled={saving}
                testID="event-show-as-host"
              />
            </View>
          </Card>
        ) : null}
        {/* Kept on the series, so the form for a moved date only says where to find them. */}
        {event && !moved ? (
          <CoHosts
            viewer={viewer}
            groupId={group.groupId}
            eventId={event.id}
            canChange={canDelete}
            disabled={saving}
            onBusyChange={setCoHostPending}
            onWritten={rereadContact}
          />
        ) : null}
        {copy ? (
          <>
            <HeldCoHosts viewer={viewer} groupId={group.groupId} coHosts={coHosts} onChange={changeCoHosts} disabled={saving} />
            <CopiedItems items={copy.items} />
          </>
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
              onPress={() => choose("Send a reminder", REMINDER_LABELS, String(values.reminderDays), (days) => set("reminderDays", Number(days)))}
              testID="event-reminder"
            />
          </RowGroup>
        ) : null}
        {!moved && !settings.reminders.enabled ? (
          <Text variant="caption" color={colors.muted}>
            Event reminders are off for this group.
          </Text>
        ) : !moved && !repeating && values.rsvp && values.spots.replyBy !== "" && values.reminderDays > 0 ? (
          <Text variant="caption" color={colors.muted} testID="reminder-reply-by-help">
            {curly(REPLY_BY_REMINDER_HELP)}
          </Text>
        ) : null}

        {editing ? null : (
          <Card onLayout={(event) => (repeatsTop.current = event.nativeEvent.layout.y)}>
            <SwitchRow
              label="Repeats"
              detail="Repeat this event on a schedule."
              value={values.repeats}
              onChange={(on) => set("repeats", on)}
              disabled={saving}
              testID="event-repeats"
            />
            {values.repeats ? (
              <>
                <RowGroup>
                  <EveryRow
                    value={values.every}
                    onChangeText={(text) => set("every", text)}
                    error={errors.recurrence_interval}
                    disabled={saving}
                  />
                  <Row
                    label="How often"
                    detail={RECURRENCE_LABELS[values.frequency]}
                    disabled={saving}
                    onPress={() => choose<RecurrenceFrequency>("How often", RECURRENCE_LABELS, values.frequency, (v) => set("frequency", v))}
                    testID="event-frequency"
                  />
                </RowGroup>
                {repeatsWords && !errors.recurrence_interval ? (
                  <Text variant="caption" color={colors.muted} testID="event-repeats-line">
                    {repeatsWords}
                  </Text>
                ) : null}
                <RowGroup>
                  <Row
                    label="Ends"
                    detail={END_MODE_LABELS[values.endMode]}
                    disabled={saving}
                    onPress={() =>
                      choose<RecurrenceEndMode>("Ends", END_MODE_LABELS, values.endMode, (mode) => {
                        set("endMode", mode);
                        // The picker always holds a date, so it starts at the first event's.
                        if (mode === "until" && !copy) setValues((held) => (held.until ? held : { ...held, until: held.start }));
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
                {values.endMode === "until" ? (
                  <>
                    {values.until ? (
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
                    ) : (
                      <ChooseDay
                        label="Repeat until"
                        zone={zone}
                        onDay={(date) => set("until", `${date}T${values.copied?.clock ?? "00:00"}`)}
                        disabled={saving}
                        testID="event-until"
                      />
                    )}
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
                        values.leadMinutes,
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

        {editing ? null : (
          <Card>
            <SwitchRow
              label={TELL_GROUP_LABEL}
              detail={tellGroupHelp(tellGroup, group.name)}
              value={tellGroup.on}
              onChange={(on) => set("tellGroup", on)}
              disabled={saving || tellGroup.disabled}
              testID="tell-group-switch"
            />
          </Card>
        )}
        <View style={styles.end} />
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    picker: { gap: space.sm, justifyContent: "space-between" },
    showAttendees: { minHeight: 48, justifyContent: "center" },
    end: { height: space.lg },
    every: {
      minHeight: MIN_TARGET + 8,
      minWidth: 72,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontFamily: fonts.body,
      fontSize: 17,
      color: colors.espresso,
      textAlign: "right",
    },
    everyInvalid: { borderColor: colors.danger },
    everyError: {
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
  }),
);
