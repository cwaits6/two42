import { DateTime } from "luxon";
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { Event, GroupMembership } from "@/data/types";
import { GroupContext, useGroup } from "@/member/GroupContext";
import { EventDetail } from "@/screens/EventDetail";
import { EventRow } from "@/screens/EventRow";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { DetailPane, ListDetail } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { DayGrid } from "./DayGrid";
import { datesByDay, dayTitle, monthPeriod, spanLabel, step, weekPeriod, type PeriodUnit } from "./grid";
import { dayMarks, readBetweenAcross, visibleEvents } from "./allGroups";
import { useEventChanges } from "./eventChanges";
import { occurrenceKey } from "./occurrence";
import { PeriodNav } from "./PeriodNav";
import { useEventSelection } from "./useEventSelection";
import { useDeviceWeekStart } from "./weekStart";

/** A month or a week of days; the chosen day's events are listed under them. */
export function PeriodView({
  unit,
  top,
  groups,
  visibleGroupIds,
  showGroupName,
  onRefresh,
}: {
  unit: PeriodUnit;
  /** What sits over the days: the view switch, and the calendar's own controls. */
  top: ReactNode;
  /** The groups whose events are read, in the member's order. */
  groups: readonly GroupMembership[];
  /** The groups the Showing row leaves on. */
  visibleGroupIds: ReadonlySet<string>;
  /** Rows name their group when the calendar shows more than one. */
  showGroupName: boolean;
  /** Pulling the days down reads what `top` shows again too. */
  onRefresh?: () => void;
}) {
  const colors = useColors();
  const { viewer, group: routeGroup } = useGroup();
  const zone = viewer.timeZone;
  const today = DateTime.now().setZone(zone).startOf("day");
  const [anchor, setAnchor] = useState<DateTime>(today);
  const [picked, setPicked] = useState<string | null>(null);
  const firstDay = useDeviceWeekStart();
  const period = unit === "month" ? monthPeriod(anchor, today, firstDay) : weekPeriod(anchor, today, firstDay);
  const from = period.from.toISOString();

  const { state, refresh, refreshing, reload } = useLoad(
    () => readBetweenAcross(backend, viewer, groups, period.from, period.to),
    [groups.map((g) => g.groupId).join(","), unit, from],
    "/g/[groupId]/calendar",
  );
  // An event added, saved or deleted on this phone changes the dates shown.
  useEventChanges(() => refresh());
  const byDay = useMemo(
    () =>
      state.status === "ready"
        ? datesByDay(visibleEvents(state.data, visibleGroupIds), zone, period.days)
        : new Map<string, Event[]>(),
    // The period's days are rebuilt on every render; the unit, first instant and first weekday decide them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, visibleGroupIds, zone, unit, from, firstDay],
  );
  const counts = useMemo(() => new Map([...byDay].map(([key, dates]) => [key, dates.length])), [byDay]);
  const marks = useMemo(() => dayMarks(byDay, groups, colors.clay), [byDay, groups, colors]);
  const shownEvents = state.status === "ready" ? visibleEvents(state.data, visibleGroupIds) : [];
  const selection = useEventSelection(routeGroup.groupId, shownEvents, groups, state.status === "ready" ? state.data : null);
  const groupName = new Map(groups.map((g) => [g.groupId, g.name]));

  const dayKey = picked && period.days.some((day) => day.toISODate() === picked) ? picked : period.key;
  const day = period.days.find((d) => d.toISODate() === dayKey)!;
  const dates = byDay.get(dayKey) ?? [];
  const goTo = (next: DateTime) => {
    setAnchor(next);
    setPicked(null);
  };

  const dayEvents =
    state.status === "loading" ? (
      <Loading rows={2} label="Loading the calendar" />
    ) : state.status === "failed" ? (
      <Failed what="the calendar" reference={state.reference} onRetry={reload} />
    ) : dates.length === 0 ? (
      <Empty message="No events on this day." />
    ) : (
      dates.map((event) => {
        const key = occurrenceKey(event);
        return (
          <EventRow
            key={`${event.group_id}|${key}`}
            event={event}
            zone={zone}
            groupName={showGroupName ? groupName.get(event.group_id) : undefined}
            timeLabel={spanLabel(event, zone) ?? undefined}
            showTile={false}
            selected={selection.selectedKey === key}
            onPress={() => selection.open(event)}
          />
        );
      })
    );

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
      <ListDetail
        wide={selection.wide}
        placeholder="Choose an event to see it here."
        list={
          <>
            <PeriodNav
              title={period.title}
              unit={unit}
              onStep={(by) => goTo(step(anchor, unit, by))}
              onToday={() => goTo(today)}
            />
            <View style={!selection.wide && styles.bleed}>
              <DayGrid
                days={period.days}
                counts={counts}
                selectedKey={dayKey}
                today={today}
                onSelect={setPicked}
                month={unit === "month" ? anchor.month : undefined}
                markColor={routeGroup.color}
                markColors={marks}
              />
            </View>
            <Text variant="eyebrow" color={colors.marigoldText} accessibilityRole="header">
              {dayTitle(day).toUpperCase()}
            </Text>
            {dayEvents}
          </>
        }
        detail={
          selection.shown && selection.shownGroup ? (
            <DetailPane>
              <GroupContext.Provider value={{ viewer, group: selection.shownGroup }}>
                <EventDetail key={selection.selectedKey} eventId={selection.shown.id} occurrence={selection.shown.start_time} manage="inline" />
              </GroupContext.Provider>
            </DetailPane>
          ) : null
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The seven days take the window's full width on a phone, so each stays a 44-point target on the narrowest one.
  bleed: { marginHorizontal: -space.lg },
});
