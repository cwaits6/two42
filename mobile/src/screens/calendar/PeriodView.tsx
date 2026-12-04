import { DateTime } from "luxon";
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { Event } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { EventDetail } from "@/screens/EventDetail";
import { EventRow } from "@/screens/EventRow";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { DayGrid } from "./DayGrid";
import { datesByDay, dayTitle, monthPeriod, spanLabel, step, weekPeriod, type PeriodUnit } from "./grid";
import { occurrenceHref, occurrenceKey, splitKey } from "./occurrence";
import { PeriodNav } from "./PeriodNav";
import { deviceWeekStart } from "./weekStart";

/** A month or a week of days; the chosen day's events are listed under them. */
export function PeriodView({ unit, viewSwitch }: { unit: PeriodUnit; viewSwitch: ReactNode }) {
  const { viewer, group } = useGroup();
  const zone = viewer.timeZone;
  const today = DateTime.now().setZone(zone).startOf("day");
  const [anchor, setAnchor] = useState<DateTime>(today);
  const [picked, setPicked] = useState<string | null>(null);
  const firstDay = useMemo(() => deviceWeekStart(), []);
  const period = unit === "month" ? monthPeriod(anchor, today, firstDay) : weekPeriod(anchor, today, firstDay);
  const from = period.from.toISOString();

  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.eventsBetween(viewer, group.groupId, period.from, period.to),
    [group.groupId, unit, from],
    "/g/[groupId]/calendar",
  );
  const byDay = useMemo(
    () => (state.status === "ready" ? datesByDay(state.data, zone, period.days) : new Map<string, Event[]>()),
    // The period's days are rebuilt on every render; the unit, first instant and first weekday decide them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, zone, unit, from, firstDay],
  );
  const counts = useMemo(() => new Map([...byDay].map(([key, dates]) => [key, dates.length])), [byDay]);
  const selection = useSelection<string>((key) => occurrenceHref(group.groupId, key));
  const open = selection.selected ? splitKey(selection.selected) : null;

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
            key={key}
            event={event}
            zone={zone}
            timeLabel={spanLabel(event, zone) ?? undefined}
            showTile={false}
            selected={selection.selected === key}
            onPress={() => selection.open(key)}
          />
        );
      })
    );

  return (
    <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
      {viewSwitch}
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
                markColor={group.color}
              />
            </View>
            <Text variant="eyebrow" color={colors.marigoldText} accessibilityRole="header">
              {dayTitle(day).toUpperCase()}
            </Text>
            {dayEvents}
          </>
        }
        detail={
          open ? (
            <DetailPane>
              <EventDetail key={selection.selected} eventId={open[0]} occurrence={open[1]} />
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
