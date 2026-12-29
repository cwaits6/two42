import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { Alert } from "react-native";

import type { Event, GroupMembership, RsvpStatus } from "@/data/types";
import { GroupContext, useGroup } from "@/member/GroupContext";
import { publishReply, queueReplySave, useReplyChanges } from "@/member/replyChanges";
import { EventDetail } from "@/screens/EventDetail";
import { backend } from "@/services";
import { CANCELLED_ANSWER } from "@/shared/cancelled";
import { dayHeading } from "@/shared/format";
import type { EveryDateStatus } from "@/shared/everyDate";
import { opensForm } from "@/shared/questions";
import { replyKey, type ReplyKey } from "@/shared/replies";
import { keepNamedParts } from "@/shared/unreadParts";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { dayKey } from "@/shared/zone";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { DetailPane, ListDetail } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { readUpcomingAcross, visibleEvents } from "./allGroups";
import { everyDateName, isEveryDateName, listReply, nextStatus, replyKeyName, withoutUnreadAnswers, withReply, type RowReply } from "./listReplies";
import { useEventChanges } from "./eventChanges";
import { ListRow } from "./ListRow";
import { occurrenceKey } from "./occurrence";
import { useEventSelection } from "./useEventSelection";

const PAGE = 20;

type Props = {
  /** What sits over the list: the view switch, and the calendar's own controls. */
  top: ReactNode;
  /** The groups whose events are read, in the member's order. */
  groups: readonly GroupMembership[];
  /** The groups the Showing row leaves on. */
  visibleGroupIds: ReadonlySet<string>;
  /** Rows name their group when the calendar shows more than one. */
  showGroupName: boolean;
  /** Pulling the list down reads what `top` shows again too. */
  onRefresh?: () => void;
};

/** Upcoming dates, a page at a time, under a heading for each day; a date that takes replies is answered on its row. */
export function CalendarList({ top, groups, visibleGroupIds, showGroupName, onRefresh }: Props) {
  const { viewer, group: routeGroup } = useGroup();
  const { state, refresh, refreshing, reload, updateData, reread } = useKeptLoad(
    "calendarList",
    async () => {
      // A failed reply read fails the list: it must not pass for the member having answered nothing.
      const upcoming = readUpcomingAcross(backend, viewer, groups);
      const [events, spots, everyDate, replies, formEventIds] = await Promise.all([
        upcoming,
        upcoming.then((dates) => backend.listSpots(viewer, dates)),
        upcoming.then((dates) => backend.everyDateAnswers(viewer, dates)),
        backend.ownReplies(viewer),
        backend.formEventIds(viewer, groups.map((group) => group.groupId)),
      ]);
      return { events, spots, everyDate, replies, formEventIds };
    },
    [viewer.userId, groups.map((g) => g.groupId).join(",")],
    "/g/[groupId]/calendar",
    {
      merge: (shown, next) => ({
        ...next,
        formEventIds: next.formEventIds ?? shown.formEventIds,
        everyDate: next.everyDate.answers ? next.everyDate : shown.everyDate,
      }),
    },
  );
  // An event added, saved or deleted on this phone changes the dates listed.
  useEventChanges(reread);
  const [shown, setShown] = useState(PAGE);
  const [saving, setSaving] = useState<ReadonlyMap<string, RsvpStatus | null>>(new Map());
  const data = state.status === "ready" ? state.data : null;
  // A save that ends later keeps an older render's readReplies, so it reads the loaded events from here.
  const loadedEvents = useRef(data?.events ?? []);
  loadedEvents.current = data?.events ?? [];
  const events = data ? visibleEvents(data.events, visibleGroupIds) : [];
  const selection = useEventSelection(routeGroup.groupId, events, groups, data);
  const zone = viewer.timeZone;
  const now = new Date();
  const groupName = new Map(groups.map((g) => [g.groupId, g.name]));

  // A read begun before a reply was saved may not hold it, so it is dropped and asked again once no row is saving.
  const writes = useRef(0);
  const rowsSaving = useRef(0);
  const dropped = useRef(false);
  // Reads can land out of order, so only the one begun last is used.
  const reads = useRef(0);
  // Rows whose saved answer may be on a waiting list or go back to the one for every date, which only the next read tells; each shows as saving until then.
  const unread = useRef(new Set<string>());
  const settle = (names: Iterable<string>) =>
    setSaving((held) => {
      const rest = new Map(held);
      for (const name of names) rest.delete(name);
      return rest;
    });
  const settleUnread = () => {
    settle([...unread.current]);
    unread.current.clear();
  };
  function readReplies() {
    const began = writes.current;
    const read = ++reads.current;
    Promise.all([
      backend.ownReplies(viewer),
      backend.listSpots(viewer, loadedEvents.current),
      backend.everyDateAnswers(viewer, loadedEvents.current),
    ]).then(
      ([replies, spots, everyDate]) => {
        if (reads.current !== read) return;
        if (writes.current === began) {
          // What the household said for every date stays when it couldn't be read, unless it was just changed here.
          const changed = [...unread.current].some(isEveryDateName);
          const said = changed ? withoutUnreadAnswers(everyDate) : everyDate;
          updateData((loaded) => {
            const next = keepNamedParts(loaded, { ...loaded, replies, spots, everyDate: said });
            return said.answers || changed ? next : { ...next, everyDate: loaded.everyDate };
          });
          settleUnread();
        } else if (rowsSaving.current === 0) readReplies();
        else dropped.current = true;
      },
      // The read logged its own failure; the rows keep the answers they show, unless one of them is out of date.
      () => {
        if (reads.current !== read || unread.current.size === 0) return;
        settleUnread();
        reload();
      },
    );
  }
  /** After a reply was saved or refused; `again` reads the replies and spots again whatever was dropped. */
  function wrote({ again = false } = {}) {
    writes.current += 1;
    if (again) dropped.current = true;
    if (!dropped.current || rowsSaving.current > 0) return;
    dropped.current = false;
    readReplies();
  }
  const isLimited = (eventId: string) => data?.spots.settings[eventId]?.spot_limit != null;
  const self = useId();
  // A reply saved elsewhere on the phone, on Home or an event's page, shows on its row.
  useReplyChanges((change) => {
    const { status, date } = change;
    if (change.from === self) return;
    if (date === null || isLimited(change.eventId)) return wrote({ again: true });
    if (status === undefined) return;
    updateData((loaded) => ({
      ...loaded,
      replies: withReply(loaded.replies, { eventId: change.eventId, date, editedId: null }, viewer.userId, status),
    }));
    wrote();
  });

  async function reply(event: Event, key: ReplyKey, current: RsvpStatus | null, picked: RsvpStatus, everyOwn: boolean) {
    if (picked === "yes" && current !== "yes" && data && opensForm(data.formEventIds, key.eventId)) {
      selection.open(event, { answer: "yes" });
      return;
    }
    const name = replyKeyName(key);
    const next = nextStatus(current, picked);
    setSaving((held) => new Map(held).set(name, next));
    // Asked at the tap: a host may have added a required question since the list loaded.
    if (next === "yes" && opensForm(await backend.formEventIds(viewer, [event.group_id]), key.eventId)) {
      settle([name]);
      selection.open(event, { answer: "yes" });
      return;
    }
    writes.current += 1;
    rowsSaving.current += 1;
    const result = await queueReplySave(key, () => backend.setReply(viewer, event, next));
    rowsSaving.current -= 1;
    const fallsBack = next === null && everyOwn;
    const again = isLimited(key.eventId) || fallsBack;
    if (!result.ok) {
      settle([name]);
      Alert.alert("Not saved", result.message);
      // The refusal may come from a limit or a reply-by date changed since the list loaded.
      wrote({ again: again || !!event.reply_by });
      if (result.message === CANCELLED_ANSWER) reread();
      return;
    }
    if (again) unread.current.add(name);
    else {
      settle([name]);
      updateData((loaded) => ({ ...loaded, replies: withReply(loaded.replies, key, viewer.userId, next) }));
    }
    wrote({ again });
    // Home, and the event beside the list when it is this one, read the answer from here.
    publishReply({ eventId: key.eventId, date: fallsBack ? null : key.date, status: next, from: self });
  }

  /** The member's own answer for every date: List names nobody else to answer for. */
  async function replyEvery(event: Event, { key, everyDate }: RowReply, picked: EveryDateStatus) {
    const current = everyDate?.statuses[viewer.userId] ?? null;
    const next = current === picked ? null : picked;
    if (next === "yes" && everyDate?.asks) return selection.open(event, { answer: "every" });
    const name = everyDateName(key.eventId);
    setSaving((held) => new Map(held).set(name, picked));
    // Asked at the tap: a host may have added a question since the list loaded.
    if (next === "yes" && (await backend.everyDateAnswers(viewer, [event])).askingIds.includes(key.eventId)) {
      settle([name]);
      return selection.open(event, { answer: "every" });
    }
    writes.current += 1;
    rowsSaving.current += 1;
    const result = await queueReplySave(key, () => backend.setEveryDate(viewer, event, [viewer.userId], next));
    rowsSaving.current -= 1;
    if (!result.ok) {
      settle([name]);
      Alert.alert("Not saved", result.message);
      if (result.message === CANCELLED_ANSWER) reread();
      return wrote();
    }
    unread.current.add(name);
    wrote({ again: true });
    publishReply({ eventId: key.eventId, date: null, from: self });
  }

  const visible = events.slice(0, shown);
  const list = visible.map((event, i) => {
    const day = dayKey(event.start_time, zone);
    const firstOfDay = i === 0 || dayKey(visible[i - 1].start_time, zone) !== day;
    const key = occurrenceKey(event);
    const mine = data ? listReply(event, data.replies, saving, viewer.userId, zone, now, data.spots, data.everyDate) : null;
    const savingEvery = mine ? ((saving.get(everyDateName(mine.key.eventId)) as EveryDateStatus | undefined) ?? null) : null;
    return (
      <Fragment key={`${event.group_id}|${key}`}>
        {firstOfDay ? (
          <Text variant="eyebrow" color={colors.marigoldText} accessibilityRole="header">
            {dayHeading(event.start_time, zone).toUpperCase()}
          </Text>
        ) : null}
        <ListRow
          testID={`list-row-${key}`}
          event={event}
          zone={zone}
          groupName={showGroupName ? groupName.get(event.group_id) : undefined}
          viewerId={viewer.userId}
          selected={selection.selectedKey === key}
          onPress={() => selection.open(event)}
          reply={
            mine && {
              ...mine,
              // An answer for every date writes this one too.
              busy: saving.has(replyKeyName(mine.key)) || !!savingEvery,
              onChoose: (picked) => {
                // Nothing of its own to clear: the date shows the answer for every date.
                if (mine.fromSeries && picked === mine.status) return;
                // Where the answers for every date couldn't be read, a repeating date may have one.
                const everyOwn = data?.everyDate.answers
                  ? !!mine.everyDate?.statuses[viewer.userId]
                  : !!(event.recurrence_frequency || event.series_id);
                void reply(event, mine.key, mine.status, picked, everyOwn);
              },
              savingEvery,
              onChooseEvery: (picked) => void replyEvery(event, mine, picked),
            }
          }
        />
      </Fragment>
    );
  });

  return (
    <Screen
      onRefresh={() => {
        refresh();
        onRefresh?.();
      }}
      refreshing={refreshing}
      wide={selection.wide}
    >
      {top}
      {state.status === "loading" ? <Loading label="Loading the calendar" /> : null}
      {state.status === "failed" ? <Failed what="the calendar" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && events.length === 0 ? <Empty message="No upcoming events." /> : null}
      {events.length > 0 ? (
        <ListDetail
          wide={selection.wide}
          placeholder="Choose an event to see it here."
          list={
            <>
              {list}
              {events.length > shown ? (
                <Button kind="secondary" label="Show more dates" onPress={() => setShown(shown + PAGE)} />
              ) : null}
            </>
          }
          detail={
            selection.shown && selection.shownGroup ? (
              <DetailPane>
                <GroupContext.Provider value={{ viewer, group: selection.shownGroup }}>
                  <EventDetail
                    key={selection.selectedKey}
                    goingPicked={selection.goingPicked}
                    everyDatePicked={selection.everyDatePicked}
                    eventId={selection.shown.id}
                    occurrence={selection.shown.start_time}
                    manage="inline"
                    onReplied={(event, status) => {
                      // A limited date is read again when the change above is heard.
                      if (isLimited(replyKey(event, zone).eventId)) return;
                      updateData((loaded) => ({
                        ...loaded,
                        replies: withReply(loaded.replies, replyKey(event, zone), viewer.userId, status),
                      }));
                      wrote();
                    }}
                  />
                </GroupContext.Provider>
              </DetailPane>
            ) : null
          }
        />
      ) : null}
    </Screen>
  );
}
