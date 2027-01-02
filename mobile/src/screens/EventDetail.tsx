import { useRouter, type Href } from "expo-router";
import { useEffect, useId, useRef, useState } from "react";
import { Alert, Linking, Platform, StyleSheet, View } from "react-native";

import type { EventDetail as EventRead } from "@/data/backend";
import type { AnswerForm } from "@/data/eventDetails";
import type { Event, RsvpStatus } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { publishReply, queueReplySave, useReplyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import { CANCELLED_ANSWER } from "@/shared/cancelled";
import { eventRootId } from "@/shared/coHosts";
import { coverOf } from "@/shared/coverPhoto";
import { askedCounts } from "@/shared/headCounts";
import { getJoinState, hasMeeting, joinButtonLabel } from "@/shared/meetings";
import { refusedDateLine, type EveryDateStatus } from "@/shared/everyDate";
import { repeatsLine } from "@/shared/repeatEvery";
import { replyKey, replyOpen } from "@/shared/replies";
import { dateSpots, NO_SPOTS_READ } from "@/shared/spots";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { formatEventDate, formatEventRange } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { CancelledLabel } from "@/ui/CancelledLabel";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { addToCalendar } from "./addToCalendar";
import { takeCopyNotice } from "./calendar/copyNotice";
import { curly } from "./calendar/curly";
import { AnswerNotices } from "./calendar/AnswerNotices";
import { AnswerUnread } from "./calendar/AnswerUnread";
import { CancelledCard } from "./calendar/CancelledCard";
import { cancelOptions, cancelSubject } from "./calendar/cancelOptions";
import { canManageCalendar } from "./calendar/canManageCalendar";
import { useEventChanges } from "./calendar/eventChanges";
import { CoverPhoto } from "./calendar/CoverPhoto";
import { isSeries } from "./calendar/eventFormRows";
import { DownloadAttendeeList } from "./calendar/DownloadAttendeeList";
import { EventAnswer } from "./calendar/EventAnswer";
import { EventManage } from "./calendar/EventManage";
import { GettingThere } from "./calendar/GettingThere";
import { EventMap } from "./calendar/EventMap";
import { HostedBy } from "./calendar/HostedBy";
import { HostMessages } from "./calendar/HostMessages";
import { HostNotes } from "./calendar/HostNotes";
import { withHouseholdReply } from "./calendar/householdReplies";
import { NotesAndAnswers } from "./calendar/NotesAndAnswers";
import type { SavedForm } from "./calendar/useAnswerDraft";
import { sentDate } from "./calendar/messageSent";
import { SendMessageButton } from "./calendar/SendMessageButton";
import { useCancelAction } from "./calendar/useCancelAction";
import { NO_EVENT_LINK, type EventLink } from "./calendar/useEventLink";
import { useFreshOpening } from "./calendar/useFreshOpening";
import { useMessageLink } from "./calendar/useMessageLink";
import { WhatsNeeded } from "./calendar/WhatsNeeded";
import { WhosComing } from "./calendar/WhosComing";

function directionsUrl(location: string): string {
  const query = encodeURIComponent(location);
  return Platform.OS === "ios" ? `https://maps.apple.com/?q=${query}` : `geo:0,0?q=${query}`;
}

/** One date of an event, read on its own so it works as a screen and as a pane beside the list. */
export function EventDetail({
  message,
  ...asked
}: DateProps & {
  /** The host's message a tapped notification or an emailed link is about; its date opens where it is now. */
  message?: string;
}) {
  const place = useMessageLink(asked.eventId, asked.occurrence, message);
  if (place.status === "finding") return <Loading rows={2} label="Loading the event" />;
  if (place.status === "gone") return <Empty message="This event isn’t on the calendar any more." />;
  return <EventDate {...asked} eventId={place.eventId} occurrence={place.occurrence} />;
}

type DateProps = {
  eventId: string;
  occurrence: string | null;
  /** The quick Going that opened this page, 0 for none: Going is picked, and nothing is saved. A new one starts the answer over. */
  goingPicked?: number;
  /** The same for Going to every date. */
  everyDatePicked?: number;
  /** What an emailed link that opened this page asked for. A new one starts the answer over. */
  link?: EventLink;
  /** Where Edit event, the cancel actions and Delete event go for someone who may use them; none when left out. */
  manage?: "header" | "inline";
  /** Told of each saved reply, for a list beside this one that shows the same answer. */
  onReplied?: (event: Event, status: RsvpStatus | null) => void;
};

/** `repliesKept`: the replies are from an earlier read, since the latest couldn't bring them. */
type KeptEvent = EventRead & { repliesKept?: true };

/** Replies and hosts that couldn't be read again stay as they were, for the same date. */
function keepUnreadParts(shown: KeptEvent | null, next: KeptEvent | null, answer: KeptEvent | null, zone: string): KeptEvent | null {
  if (!shown || !next) return next;
  const [was, is] = [replyKey(shown.event, zone), replyKey(next.event, zone)];
  if (was.eventId !== is.eventId || was.date !== is.date) return next;
  // Without the host's check the new replies leave out what only a host is shown.
  const unread = next.replies === "unavailable" || (!!next.replies && !!answer?.unreadParts?.includes("access"));
  const keepReplies = unread && !!shown.replies && shown.replies !== "unavailable";
  return {
    ...next,
    hosts: next.hosts === "unavailable" ? shown.hosts : next.hosts,
    ...(keepReplies ? { replies: shown.replies, repliesKept: true as const } : {}),
  };
}

function EventDate({
  eventId,
  occurrence,
  goingPicked = 0,
  everyDatePicked = 0,
  link = NO_EVENT_LINK,
  onReplied,
  manage,
}: DateProps) {
  const { viewer, group } = useGroup();
  const { state, reload, updateData, reread, readNow, confirmed, stale } = useKeptLoad(
    "event",
    (): Promise<KeptEvent | null> => backend.event(viewer, group.groupId, eventId, occurrence),
    [group.groupId, eventId, occurrence],
    "/g/[groupId]/calendar/[id]",
    { merge: (shown, next, answer) => keepUnreadParts(shown, next, answer, viewer.timeZone) },
  );
  // The id of the event's chat; no row until a read answers with one.
  const chat = useKeptLoad("eventChat", () => backend.eventChat(viewer, eventId), [eventId], "/g/[groupId]/calendar/[id]", { keepNone: true });
  const refreshChat = chat.reread;
  const [saving, setSaving] = useState<RsvpStatus | null>(null);
  const [savingEvery, setSavingEvery] = useState<EveryDateStatus | null>(null);
  // Who the next reply is for, and whether one was saved. Each is held with the date and quick Going it was
  // for, so another opens with only the member and nothing saved yet.
  const asked = `${eventId}|${occurrence ?? ""}|${goingPicked}|${everyDatePicked}|${link.opened}`;
  const [picked, setPicked] = useState<{ asked: string; ids: readonly string[] } | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  // As the page stood when the link opened: a later quick Going is not the link's, and a save still on its way
  // means the answer read may not be the one the link finds.
  const atLink = () => ({ opened: link.opened, asked, overSave: saving !== null || savingEvery !== null });
  const [linked, setLinked] = useState(atLink);
  if (linked.opened !== link.opened) setLinked(atLink());
  const self = useId();
  // The read as it is when a save returns, which may not be the one it was tapped on.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });
  // A reply to this date saved somewhere else on the phone, such as Home's row, is read again here.
  useReplyChanges((change) => {
    if (change.from === self) return;
    refreshChat();
    // A first read still in flight may have started before the save, and which date it shows isn't known yet.
    if (state.status === "loading") return reread();
    const shown = state.status === "ready" ? state.data : null;
    // Unavailable replies are read again too: the save shows the connection is back.
    if (!shown) return;
    const key = replyKey(shown.event, viewer.timeZone);
    // Even one that matches what is shown: a read still in flight may hold the answer before it.
    if (key.eventId === change.eventId && (change.date === null || key.date === change.date)) reread();
  });
  // An add, edit or delete saved on this phone may have changed or removed this date.
  useEventChanges(() => {
    reread();
    refreshChat();
  });
  const router = useRouter();
  const cancelling = useCancelAction(viewer, readAgain);
  // Read with every read of the date and every answer saved here: an answer decides whether the contact's number shows.
  const read = state.status === "ready" ? state.data : null;
  const thereKey = read ? replyKey(read.event, viewer.timeZone) : null;
  const thereOf = thereKey ? `${thereKey.eventId}|${thereKey.date}` : null;
  // A failed read is logged where it is made; the page shows without the section.
  const { state: there, reread: rereadThere } = useKeptLoad(
    "eventGettingThere",
    async () => {
      if (!thereOf) return null;
      const [rootEventId, date] = thereOf.split("|");
      return backend.eventGettingThere(viewer, group.groupId, rootEventId, date);
    },
    [group.groupId, thereOf],
    "/g/[groupId]/calendar/[id]",
  );
  const thereFor = useRef({ thereOf, read });
  useEffect(() => {
    const before = thereFor.current;
    thereFor.current = { thereOf, read };
    if (before.thereOf === thereOf && before.read !== read) rereadThere();
  }, [thereOf, read, rereadThere]);

  // An answer started by a quick Going or an emailed link is compared with the one saved now, so it waits for a read.
  const startsAnswer = goingPicked > 0 || everyDatePicked > 0 || link.opened > 0;
  const partFailed = !!read?.repliesKept;
  const answer = useFreshOpening(startsAnswer ? asked : null, { readNow, confirmed, stale, partFailed });

  // Said here and not on the form, whose own sheet would take the alert with it as it closes.
  const isOpen = state.status !== "loading";
  useEffect(() => {
    const notice = isOpen ? takeCopyNotice(eventId) : null;
    if (notice) Alert.alert(curly(notice), undefined, [{ text: "OK" }]);
  }, [isOpen, eventId]);

  if (state.status === "loading") return <Loading rows={2} label="Loading the event" />;
  if (state.status === "failed") return <Failed what="the event" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This event isn’t on the calendar any more." />;

  const detail = state.data;
  const { event } = detail;
  const openDirections = () => void Linking.openURL(directionsUrl(event.location ?? ""));
  const chatId = chat.state.status === "ready" ? chat.state.data : null;
  const replies = detail.replies === "unavailable" ? null : detail.replies;
  const zone = viewer.timeZone;
  const now = new Date();
  const joinState = getJoinState(now, event.start_time, event.end_time, event.meeting_lead_minutes);
  const canReply = !!replies && replyOpen(now, event.start_time, event.end_time);

  const hasChooser = !!replies && replies.household.length > 1;
  const linkedIds = hasChooser && answered !== asked && linked.asked === asked ? link.people.filter((id) => replies.household.some((p) => p.id === id)) : [];
  const pickedIds = picked?.asked === asked ? picked.ids : linkedIds.length > 0 ? linkedIds : [viewer.userId];
  // A read since can drop someone who left the group while they were chosen.
  const chosenIds = hasChooser ? pickedIds.filter((id) => replies.household.some((p) => p.id === id)) : [viewer.userId];

  const spots = dateSpots(event, replyKey(event, zone), replies?.spots ?? NO_SPOTS_READ, { now, timeZone: zone });

  function toggleChosen(id: string) {
    setPicked({
      asked,
      ids: chosenIds.includes(id) ? chosenIds.filter((other) => other !== id) : [...chosenIds, id],
    });
  }

  async function readAgain() {
    try {
      const read = await backend.event(viewer, group.groupId, eventId, occurrence);
      updateData(() => read);
    } catch {
      // The answer shown is out of date now, so the page loads afresh and says so if it can't.
      reload();
    }
  }

  async function saveAnswer(ids: readonly string[], next: RsvpStatus | null, tapped: RsvpStatus, form?: SavedForm): Promise<boolean> {
    if (!replies || ids.length === 0) return false;
    // Nothing of their own to clear: the date shows their answer for every date.
    if (next === null && ids.every((id) => replies.fromSeriesIds?.includes(id))) return false;
    setSaving(tapped);
    const key = replyKey(event, zone);
    const result = await queueReplySave(key, () =>
      form && next
        ? backend.saveAnswer(viewer, event, [...ids], next, { counts: form.counts, details: form.details })
        : hasChooser
          ? backend.setHouseholdReply(viewer, event, [...ids], next)
          : backend.setReply(viewer, event, next),
    );
    if (!result.ok) {
      setSaving(null);
      // A refusal may come from a question, a limit or a reply-by date a host changed since this was read.
      if (form || spots.limited || spots.replyBy || result.message === CANCELLED_ANSWER) reread();
      Alert.alert("Not saved", result.message);
      return false;
    }
    // Someone's date goes back to their answer for every date, with what they said there.
    const fallsBack = next === null && ids.some((id) => replies.everyDate?.statuses[id]);
    // Only a new read tells a spot from the waiting list, or what a date fell back to, so the answer shows as saving until it lands.
    const reads = spots.limited || fallsBack;
    if (reads) await readAgain();
    else {
      updateData((held) =>
        held?.replies && held.replies !== "unavailable"
          ? { ...held, replies: withHouseholdReply(held.replies, viewer.userId, ids, next, form?.counts && askedCounts(form.counts, event), form?.own) }
          : held,
      );
    }
    setSaving(null);
    // A read since the tap may list nobody else, and may not count this save, so it is read again.
    const since = latest.current.status === "ready" ? latest.current.data?.replies : null;
    const missed =
      since && since !== "unavailable" && ids.some((id) => id !== viewer.userId && !since.household.some((p) => p.id === id));
    // The date's totals, what a host sees of everyone, and the Supper club note a cleared answer goes back to are only ever read.
    const refills = next === null && replies.details?.asks.foodNeeds;
    if (!reads && (missed || event.ask_head_counts || form || replies.details?.host || refills)) reread();
    setAnswered(asked);
    // An answer puts someone in the chat, or takes them out.
    refreshChat();
    setPicked({ asked, ids: chosenIds });
    // A save for others alone leaves the member's own answer, which this screen may hold out of date.
    const own = ids.includes(viewer.userId) ? next : undefined;
    publishReply({ eventId: key.eventId, date: fallsBack ? null : key.date, status: own, from: self });
    if (own !== undefined && !fallsBack) onReplied?.(event, own);
    return true;
  }

  async function saveEveryDate(
    ids: readonly string[],
    next: EveryDateStatus | null,
    tapped: EveryDateStatus,
    form?: AnswerForm,
  ): Promise<readonly string[] | null> {
    setSavingEvery(tapped);
    const key = replyKey(event, zone);
    const result = await queueReplySave(key, () => backend.setEveryDate(viewer, event, [...ids], next, form));
    if (result.ok) {
      await readAgain();
      setAnswered(asked);
      publishReply({ eventId: key.eventId, date: null, from: self });
    }
    setSavingEvery(null);
    if (result.ok) return result.refused.map((date) => refusedDateLine(date.spots_left, formatEventDate(date.starts_at, zone)));
    // A refusal may come from a question a host changed since this was read.
    if (form || result.message === CANCELLED_ANSWER) reread();
    Alert.alert("Not saved", result.message);
    return null;
  }

  // The date as read, which a save on this phone may have moved from the one asked for.
  const shownDate = occurrence ? event.start_time : null;
  const { date, eventId: rootId } = replyKey(event, zone);
  const gettingThere = <GettingThere there={there.status === "ready" ? there.data : null} />;
  const sendMessage =
    detail.access.canEdit && event.is_rsvp_enabled && !detail.isDateGone ? (
      <SendMessageButton key={`${eventRootId(event)}|${sentDate(event, date)}`} event={event} groupId={group.groupId} date={date} onSent={reread} />
    ) : null;
  // Only with the replies: a host whose page couldn't read them has no list to copy.
  const hostActions = sendMessage ? (
    <View style={styles.actions}>
      {sendMessage}
      <DownloadAttendeeList key={`${event.id}|${date}`} groupId={group.groupId} eventId={event.id} date={date} />
    </View>
  ) : null;
  const cover = coverOf(event);
  const options = cancelOptions(event, detail.hasDateToCome, shownDate, now);
  const manageEvent = (placement: "header" | "inline") => (
    <EventManage
      event={event}
      occurrence={shownDate}
      access={detail.access}
      hasDateToCome={detail.hasDateToCome}
      isDateGone={detail.isDateGone}
      onCancel={cancelling.running ? undefined : cancelling.ask}
      placement={placement}
    />
  );
  const whosComing = replies ? (
    <>
      <WhosComing replies={replies} viewer={viewer} action={hostActions} />
      <NotesAndAnswers replies={replies} viewer={viewer} />
    </>
  ) : null;
  return (
    <View style={styles.stack}>
      {manage === "header" ? manageEvent("header") : null}
      {cover ? <CoverPhoto key={cover.url} cover={cover} /> : null}
      <View style={styles.head}>
        <View style={styles.eyebrowRow}>
          <Text variant="eyebrow" color={colors.marigoldText} style={styles.eyebrow}>
            {detail.groupName.toUpperCase()}
          </Text>
          {manage === "inline" ? manageEvent("inline") : null}
        </View>
        {options.cancelled ? <CancelledLabel /> : null}
        <Text variant="title">{event.title}</Text>
        <Text variant="body">{formatEventDate(event.start_time, zone)}</Text>
        <Text variant="body" color={colors.subtle}>
          {formatEventRange(event.start_time, event.end_time, zone)}
        </Text>
        {event.recurrence_frequency || event.series_id ? (
          <Text variant="callout" color={colors.muted}>
            {repeatsLine(event.recurrence_frequency ?? "weekly", event.recurrence_frequency ? event.recurrence_interval : 1) ?? "Repeats"}
          </Text>
        ) : null}
      </View>

      {cancelling.done || cancelling.running?.action === "cancel" ? (
        <Text variant="bodyStrong" color={colors.subtle} accessibilityLiveRegion="polite" testID="event-cancel-status">
          {cancelling.running?.line ?? cancelling.done}
        </Text>
      ) : null}

      <HostNotes viewer={viewer} of={replyKey(event, zone)} isWhole={!occurrence && (isSeries(event) || event.series_id === eventId)} />

      {cancelling.sheet}
      {!options.cancelled && hasMeeting(event) && joinState !== "ended" ? (
        <Card>
          <Text variant="eyebrow" color={joinState === "live" ? colors.success : colors.marigoldText}>
            {joinState === "live" ? "LIVE NOW · ONLINE MEETING" : "ONLINE MEETING"}
          </Text>
          {event.meeting_url ? (
            <Button
              label={joinButtonLabel(event.meeting_url)}
              kind={joinState === "live" ? "primary" : "secondary"}
              onPress={() => Linking.openURL(event.meeting_url!)}
            />
          ) : null}
          {event.meeting_id ? <Text variant="callout" selectable>{`Meeting ID ${event.meeting_id}`}</Text> : null}
          {event.meeting_passcode ? <Text variant="callout" selectable>{`Passcode ${event.meeting_passcode}`}</Text> : null}
        </Card>
      ) : null}

      {chatId ? (
        <RowGroup>
          <Row
            icon="message"
            label="Event chat"
            // The Messages list goes beneath the chat, so Back from it lands there.
            onPress={() => router.push(`/g/${group.groupId}/messages/${chatId}` as Href, { withAnchor: true })}
            testID="event-chat"
          />
        </RowGroup>
      ) : null}

      <HostedBy hosts={detail.hosts} />

      {detail.access.canEdit ? <AnswerNotices eventId={eventRootId(event)} /> : null}

      {gettingThere}

      {options.cancelled ? (
        <CancelledCard
          target={options.target}
          canRestore={options.restorable && (canManageCalendar(group) || detail.access.canEdit)}
          removed={detail.removed}
          running={cancelling.running}
          onAsk={(action) => cancelling.ask(action, cancelSubject(event, options.target, zone), formatEventDate(event.start_time, zone))}
        >
          {detail.replies === "unavailable" ? (
            <>
              <RepliesUnavailable />
              {sendMessage}
            </>
          ) : (
            whosComing
          )}
        </CancelledCard>
      ) : replies ? (
        <Card>
          <Text variant="heading">Are you going?</Text>
          {canReply && answer.status === "reading" ? <Loading rows={1} label="Loading your answer" /> : null}
          {canReply && answer.status === "failed" ? <AnswerUnread reference={stale} onRetry={answer.retry} /> : null}
          {canReply && (answer.status === "open" || answer.status === "closed") ? (
            <EventAnswer
              key={asked}
              replies={replies}
              viewerId={viewer.userId}
              chosenIds={chosenIds}
              saving={saving}
              savingEvery={savingEvery}
              goingPicked={goingPicked > 0 && answered !== asked}
              everyDatePicked={everyDatePicked > 0 && answered !== asked}
              link={answered === asked ? NO_EVENT_LINK : link}
              linkOverSave={linked.overSave}
              onToggle={toggleChosen}
              onChooseOnlySelf={() => setPicked({ asked, ids: [viewer.userId] })}
              settings={event}
              spots={spots}
              onSave={saveAnswer}
              onSaveEvery={saveEveryDate}
              reads={{ readNow, stale, partFailed }}
            />
          ) : null}
          {canReply ? null : (
            <Text variant="callout" color={colors.muted}>
              Replies are closed for this date.
            </Text>
          )}
          {whosComing}
        </Card>
      ) : detail.replies === "unavailable" ? (
        <Card>
          <Text variant="heading">Are you going?</Text>
          <RepliesUnavailable />
          {sendMessage}
        </Card>
      ) : null}

      <WhatsNeeded eventId={rootId} date={date} dateLabel={formatEventDate(event.start_time, zone)} />

      <HostMessages event={event} date={date} isHost={detail.access.canEdit} />

      {event.location ? (
        <Card>
          <Text variant="eyebrow" color={colors.marigoldText}>
            WHERE
          </Text>
          {/* One child of the card, so a map that hasn't arrived adds no gap. */}
          <View>
            <Text variant="body" selectable>
              {event.location}
            </Text>
            <EventMap location={event.location} onPress={openDirections} />
          </View>
          <Button kind="secondary" label="Directions" onPress={openDirections} />
        </Card>
      ) : null}

      {event.description ? (
        <Card>
          <Text variant="eyebrow" color={colors.marigoldText}>
            ABOUT THIS EVENT
          </Text>
          <Text variant="body" selectable>
            {event.description}
          </Text>
        </Card>
      ) : null}

      {options.cancelled ? null : <Button kind="secondary" label="Add to calendar" onPress={() => addToCalendar(event)} />}
      <Button
        kind="secondary"
        label="Subscribe"
        testID="event-subscribe"
        // Subscribed to by the id its screen was opened with, as on the web: every date of a repeating event, the one date of an edited one.
        onPress={() => router.push({ pathname: "/subscribe-calendar", params: { eventId, eventTitle: event.title } })}
      />
    </View>
  );
}

const RepliesUnavailable = () => (
  <Text variant="callout" color={colors.muted}>
    Replies unavailable. Try again later.
  </Text>
);

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { gap: space.xs },
  actions: { gap: space.sm },
  eyebrowRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  eyebrow: { flex: 1 },
});
