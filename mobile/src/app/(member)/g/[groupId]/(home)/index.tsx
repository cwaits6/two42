import { useFocusEffect, useRouter, type Href } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { Alert, AppState, Platform, StyleSheet, type ScrollViewInstance } from "react-native";

import type { RsvpStatus } from "@/data/types";
import { offersAllGroups } from "@/groups/activeGroup";
import type { GroupHomeReads, HomeReadName } from "@/data/homeReads";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { publishReply, queueReplySave, useReplyChanges } from "@/member/replyChanges";
import { useServingChanges } from "@/member/servingChanges";
import { AllGroupsHome } from "@/screens/AllGroupsHome";
import { announcementSession, noticeFor, useRefreshOnAnnouncementWrite } from "@/screens/announcements/announcementSession";
import { useEventChanges } from "@/screens/calendar/eventChanges";
import { withTap } from "@/screens/calendar/goingTap";
import { buildGroupHome, isLimited, withReply, type HomeOpen, type WeekReply } from "@/screens/home/groupHome";
import { NewTiles } from "@/screens/home/NewTiles";
import { NoticeCard } from "@/screens/home/NoticeCard";
import { RestoreMessagesCard } from "@/screens/home/RestoreMessagesCard";
import { StartingNow } from "@/screens/home/StartingNow";
import { ToDo } from "@/screens/home/ToDo";
import { replyId, WeekRows } from "@/screens/home/WeekRows";
import { lessonNoticeFor, lessonSession, useRefreshOnLessonWrite } from "@/screens/lessons/lessonSession";
import { useBlockChanges } from "@/screens/messages/blocks";
import { NextSupperCard } from "@/screens/homeCards/NextSupperCard";
import { ServingCards } from "@/screens/homeCards/ServingCards";
import { PrayerCard } from "@/screens/PrayerCard";
import { Notice } from "@/screens/supperClub/Notice";
import { TabHeader } from "@/screens/TabHeader";
import { usePraying } from "@/screens/usePraying";
import { activeGroup, backend } from "@/services";
import { CANCELLED_ANSWER } from "@/shared/cancelled";
import { greeting } from "@/shared/format";
import { msUntilNextJoinTransition } from "@/shared/meetings";
import { opensForm } from "@/shared/questions";
import { useStore } from "@/shared/store";
import { keepUnread } from "@/shared/keepUnread";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

function SectionHead({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <AdaptiveRow style={styles.sectionHead}>
      <Text variant="heading" style={styles.sectionTitle}>
        {title}
      </Text>
      {action && onAction ? <Button kind="plain" label={action} onPress={onAction} /> : null}
    </AdaptiveRow>
  );
}

export default function Home() {
  const all = useStore(activeGroup.allGroups);
  const { groups } = useMember();
  return all && offersAllGroups(groups) ? <AllGroupsHome /> : <GroupHome />;
}

/**
 * The time Home is built for. The tab stays mounted while events start and end and the day turns, so it is
 * read again each minute and on return to the app.
 */
function useNow(): { now: Date; tick: () => void } {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return { now, tick: () => setNow(new Date()) };
}

/** The parts each failed read leaves out, beyond the one of its own name. */
const HOME_PARTS: Partial<Record<HomeReadName, (keyof GroupHomeReads)[]>> = {
  directory: ["people", "households"],
  prayer: ["openPrayers", "hasOpenPrayer"],
  answered: ["answeredPrayers"],
};

/** A section whose read failed keeps what it showed, and says nothing of the failure. */
function keepHomeParts(shown: GroupHomeReads, next: GroupHomeReads): GroupHomeReads {
  const merged = keepUnread(shown, next);
  const failed = Object.entries(next.failed).filter(([name]) =>
    (HOME_PARTS[name as HomeReadName] ?? [name as keyof GroupHomeReads]).some((part) => merged[part] === null),
  );
  // The places left belong to the dates they were read for.
  return { ...merged, spots: next.events === null ? shown.spots : next.spots, failed: Object.fromEntries(failed) };
}

function GroupHome() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = `/g/${group.groupId}`;
  const { now, tick } = useNow();
  const { state, refresh, refreshing, reload, updateData, reread } = useKeptLoad(
    "groupHome",
    async () => {
      const reads = await backend.groupHome(viewer, group.groupId);
      tick();
      return reads;
    },
    [group.groupId],
    "/g/[groupId]",
    { merge: keepHomeParts },
  );
  const reads = state.status === "ready" ? state.data : null;
  const self = useId();
  const home = useMemo(
    () => (reads ? buildGroupHome(reads, { groupId: group.groupId, userId: viewer.userId, timeZone: viewer.timeZone, now }) : null),
    [reads, group.groupId, viewer.userId, viewer.timeZone, now],
  );

  const starting = home?.startingNow ?? null;
  const untilPanelChanges = starting ? msUntilNextJoinTransition(now, starting.startTime, starting.endTime, starting.leadMinutes) : null;
  const panelChangesAt = untilPanelChanges === null ? null : now.getTime() + untilPanelChanges;
  // The join panel changes on the minute the event ends, not on the next minute's tick.
  useEffect(() => {
    if (panelChangesAt === null) return;
    const timer = setTimeout(tick, Math.max(0, panelChangesAt - Date.now()) + 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelChangesAt]);

  const praying = usePraying(viewer, (change) =>
    updateData((held) => (held.openPrayers ? { ...held, openPrayers: change(held.openPrayers) } : held)),
  );

  // A reply saved here or on the event's page reaches the rows the same way.
  useReplyChanges((change) => {
    const { status, date } = change;
    if (date === null || isLimited(reads?.events ?? null, change.eventId)) {
      // The row that saved it here reads Home again itself.
      if (change.from !== self) reread();
      return;
    }
    if (status === undefined) return;
    updateData((held) => (held.rsvps ? { ...held, rsvps: withReply(held.rsvps, { eventId: change.eventId, date }, viewer.userId, status) } : held));
  });
  // A date taken or cancelled on a team's page changes this week's serving marks.
  useServingChanges(reread);
  // An event cancelled, restored or changed on this phone changes this week and its notices.
  useEventChanges(reread);
  // An announcement or lesson added, changed or deleted on this phone changes what is new in the group.
  const announced = useRefreshOnAnnouncementWrite(reread);
  const lessons = useRefreshOnLessonWrite(reread);
  // A line about a write says nothing about the next visit, to Home or to the page that would show it.
  useFocusEffect(
    useCallback(
      () => () => {
        if (announcementSession.get().notice) announcementSession.say(null);
        if (lessonSession.get().notice) lessonSession.say(null);
      },
      [],
    ),
  );
  // A form closes to wherever Home was scrolled, and its line is at the top.
  const announcedLine = noticeFor(announced, group.groupId);
  const lessonLine = lessons.landsOn === base ? lessonNoticeFor(lessons, group.groupId) : null;
  const scroller = useRef<ScrollViewInstance>(null);
  const headerHeight = useContext(HeaderHeightContext) ?? 0;
  useEffect(() => {
    if (!announcedLine && !lessonLine) return;
    scroller.current?.scrollTo({ y: Platform.OS === "ios" ? -headerHeight : 0, animated: false });
    // A header height that changes later leaves the member where they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announcedLine, lessonLine]);
  // A block or unblock changes which prayer requests show. Read afresh rather than refreshed, so a
  // failed read shows Home's failed state instead of keeping a blocked person's request.
  useBlockChanges(reload);
  const [savingReplies, setSavingReplies] = useState<ReadonlySet<string>>(new Set());
  const setSaving = (id: string, saving: boolean) =>
    setSavingReplies((ids) => {
      const next = new Set(ids);
      if (saving) next.add(id);
      else next.delete(id);
      return next;
    });
  const open = (target: HomeOpen) => {
    if (target.anchored) router.push(target.app as Href, { withAnchor: true });
    else router.navigate(target.app as Href);
  };
  async function reply(row: WeekReply, chosen: RsvpStatus) {
    if (chosen === "yes" && row.status !== "yes" && row.form) return open({ app: withTap(row.form, Date.now()) });
    // Nothing of its own to clear: the date shows the answer for every date.
    if (row.fromSeries && row.status === chosen) return;
    // Tapping the current answer again clears it, as on the web.
    const next = row.status === chosen ? null : chosen;
    setSaving(replyId(row), true);
    // Asked at the tap: a host may have added a required question since Home loaded.
    if (next === "yes" && opensForm(await backend.formEventIds(viewer, [group.groupId]), row.eventId)) {
      setSaving(replyId(row), false);
      return open({ app: withTap(row.page, Date.now()) });
    }
    const result = await queueReplySave(row, () => backend.setReply(viewer, row.event, next));
    // Clearing one date of a repeating event may go back to an answer for every date.
    const mayFallBack = next === null && !!(row.event.series_id || row.event.recurrence_frequency);
    const change = { eventId: row.eventId, date: mayFallBack ? null : row.date, status: next, from: self };
    if (result.ok) publishReply(change);
    // Only a new read tells a spot from the waiting list, shows the limit or the closed replies that refused it, or tells what a cleared date says now.
    if (row.spots.limited || row.spots.replyBy || (!result.ok && result.message === CANCELLED_ANSWER) || (result.ok && mayFallBack)) {
      try {
        const read = await backend.groupHome(viewer, group.groupId);
        updateData(() => read);
      } catch {
        // The answer shown is out of date now, so Home loads afresh and says so if it can't.
        reload();
      }
    }
    setSaving(replyId(row), false);
    if (!result.ok) Alert.alert("Not saved", result.message);
  }

  const openCalendar = () => router.navigate(`${base}/calendar` as Href);
  const openAnnouncements = () => router.push(`${base}/announcements` as Href);
  const openPrayer = () => router.push(`${base}/group/prayer` as Href, { withAnchor: true });
  const addEvent = () => router.push(`${base}/add-event` as Href);
  const addAnnouncement = () => router.push(`${base}/announcements/new` as Href);
  const refreshAll = () => {
    tick();
    refresh();
  };

  const name = viewer.preferredName || viewer.firstName;
  const weekEmpty = home?.weekRows?.length === 0 && home.celebrations?.length === 0;

  return (
    <>
      <TabHeader title="Home" />
      <Screen onRefresh={refreshAll} refreshing={refreshing} scrollRef={scroller} scrollToOverflowEnabled>
        <Text variant="largeTitle">{name ? `${greeting()}, ${name}` : greeting()}</Text>
        <Notice notice={announcedLine} />
        <Notice notice={lessonLine} />
        <RestoreMessagesCard />
        {state.status === "loading" ? <Loading label="Loading your group" /> : null}
        {state.status === "failed" ? <Failed what="your group" reference={state.reference} onRetry={reload} /> : null}
        {home?.nothingAtAll ? (
          <>
            <ToDo refreshing={refreshing} onOpen={open} />
            <NextSupperCard refreshing={refreshing} />
            <ServingCards refreshing={refreshing} />
            <Empty message="No upcoming events." action={group.isLeader ? { label: "Add event", onPress: addEvent } : undefined} />
            <SectionHead title="Announcements" action="All announcements" onAction={openAnnouncements} />
            <Empty
              message="No announcements yet."
              action={group.isLeader ? { label: "Add announcement", onPress: addAnnouncement } : undefined}
            />
            <SectionHead title="Prayer" action="All requests" onAction={openPrayer} />
            <Empty message="No prayer requests yet." />
          </>
        ) : home ? (
          <>
            {home.startingNow ? <StartingNow event={home.startingNow} now={now} onOpen={open} /> : null}
            {home.notices.map((notice) => (
              <NoticeCard key={notice.key} notice={notice} onOpen={open} />
            ))}
            <ToDo refreshing={refreshing} onOpen={open} />

            <NextSupperCard refreshing={refreshing} />
            <ServingCards refreshing={refreshing} />

            <SectionHead title="This week" action="Calendar" onAction={openCalendar} />
            {home.weekRows === null ? (
              <Failed what="this week’s events" reference={home.references.week ?? ""} onRetry={refreshAll} />
            ) : null}
            <WeekRows
              rows={home.weekRows ?? []}
              celebrations={home.celebrations ?? []}
              savingReplies={savingReplies}
              onOpen={open}
              onReply={(row, status) => void reply(row, status)}
            />
            {home.celebrations === null ? (
              <Failed what="birthdays and anniversaries" reference={home.references.celebrations ?? ""} onRetry={refreshAll} />
            ) : null}
            {weekEmpty ? (
              <Empty
                message="Nothing on the calendar this week."
                action={group.isLeader ? { label: "Add event", onPress: addEvent } : undefined}
              />
            ) : null}

            {/* The heading stays with nothing new, for its link to the group's older announcements. */}
            <SectionHead title="New in the group" action="All announcements" onAction={openAnnouncements} />
            {home.newTiles === null ? (
              <Failed what="what’s new in the group" reference={home.references.fresh ?? ""} onRetry={refreshAll} />
            ) : home.newTiles.length > 0 ? (
              <NewTiles tiles={home.newTiles} zone={viewer.timeZone} now={now} onOpen={open} />
            ) : group.isLeader ? (
              <Button kind="secondary" label="Add announcement" onPress={addAnnouncement} />
            ) : null}

            {home.prayerFailed || home.prayer ? (
              <>
                <SectionHead title="Prayer" action="All requests" onAction={openPrayer} />
                {home.prayerFailed ? (
                  <Failed what="prayer requests" reference={home.references.prayer ?? ""} onRetry={refreshAll} />
                ) : home.prayer ? (
                  <PrayerCard
                    request={home.prayer}
                    zone={viewer.timeZone}
                    busy={praying.busy(home.prayer.id)}
                    onTogglePraying={() => {
                      if (home.prayer) void praying.toggle(home.prayer);
                    }}
                    onPress={() => router.push(`${base}/group/prayer/${home.prayer?.id}` as Href, { withAnchor: true })}
                  />
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  sectionHead: { justifyContent: "space-between", marginTop: space.sm },
  sectionTitle: adaptiveText,
});
