"use client";

import type { CSSProperties } from "react";
import { useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { DateTime } from "luxon";
import { blockStyle } from "@/components/events/blockStyle";
import { CalendarToolbar } from "@/components/events/CalendarToolbar";
import type { CalendarGroup } from "@/components/events/EventsPageClient";
import { eventDetailHref, expandVisibleEvents } from "@/components/events/visibleEvents";
import {
  GRID_MINUTES,
  HOUR_HEIGHT_PX,
  MIN_BLOCK_PX,
  addDays,
  dayKey,
  formatDayTime,
  formatTime,
  gridHours,
  layoutLanes,
  localeWeekStart,
  placeSegment,
  segmentOn,
  spansDays,
  weekDays,
  weekTitle,
  weekdayShort,
  type Lane,
} from "@/components/events/weekGrid";
import { CANCELLED_LABEL, type Removal } from "@/lib/events/cancelled";
import { isCancelledOccurrence, markedTitle } from "@/lib/events/cancelledNotices";
import { zoned } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

interface EventWeekViewProps {
  groups: CalendarGroup[];
  events: Event[];
  /** The cancelled events and dates the viewer took off their own calendar. */
  removals: readonly Removal[];
  visibleGroupIds: ReadonlySet<string>;
  /** The org's zone, resolved by the server; the grid's days and hours are its wall clock. */
  timeZone: string;
  viewSwitch: ReactNode;
}

type Block = {
  key: string;
  href: string;
  title: string;
  isCancelled: boolean;
  time: string;
  tooltip: string;
  style: CSSProperties;
};

type TimedBlock = Block & { topMinutes: number; durationMinutes: number; lane: Lane };

type DayColumn = { date: DateTime; key: string; allDay: Block[]; timed: TimedBlock[] };

export default function EventWeekView({ groups, events, removals, visibleGroupIds, timeZone, viewSwitch }: EventWeekViewProps) {
  const firstDay = useMemo(() => localeWeekStart(navigator.language), []);
  const now = () => DateTime.now().setZone(timeZone);
  const [anchor, setAnchor] = useState<DateTime>(now);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const todayKey = dayKey(now());
  const days = useMemo(() => weekDays(anchor, firstDay), [anchor, firstDay]);
  const inWeek = (key: string) => days.some((d) => dayKey(d) === key);
  const phoneKey =
    selectedKey && inWeek(selectedKey) ? selectedKey : inWeek(todayKey) ? todayKey : dayKey(days[0]);

  const columns = useMemo(
    () => buildColumns(days, groups, expandVisibleEvents(events, visibleGroupIds, timeZone, removals), timeZone),
    [days, groups, events, removals, visibleGroupIds, timeZone]
  );
  const phoneColumn = columns.find((c) => c.key === phoneKey) ?? columns[0];

  const tabsId = useId();
  const tabId = (key: string) => `${tabsId}-tab-${key}`;
  const panelId = `${tabsId}-panel`;

  // Arrow keys, Home and End move the selected day and its focus, the tabs contract.
  const onDayKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const index = columns.findIndex((c) => c.key === phoneKey);
    let next: number;
    if (e.key === "ArrowRight") next = (index + 1) % columns.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + columns.length) % columns.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = columns.length - 1;
    else return;
    e.preventDefault();
    setSelectedKey(columns[next].key);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  const goTo = (date: DateTime) => {
    setAnchor(date);
    setSelectedKey(null);
  };

  return (
    <div>
      <CalendarToolbar
        viewSwitch={viewSwitch}
        nav={{
          title: weekTitle(days),
          unit: "week",
          onPrev: () => goTo(addDays(anchor, -7)),
          onNext: () => goTo(addDays(anchor, 7)),
          onToday: () => goTo(now()),
        }}
      />
      <div>

        <div className="md:hidden">
          <div
            role="tablist"
            aria-label="Day"
            onKeyDown={onDayKeyDown}
            className="mb-3 grid grid-cols-7 gap-0.5"
          >
            {columns.map((column) => {
              const selected = column.key === phoneKey;
              const isToday = column.key === todayKey;
              return (
                <button
                  key={column.key}
                  id={tabId(column.key)}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => setSelectedKey(column.key)}
                  className={`flex min-h-14 flex-col items-center justify-center rounded-xl border-2 text-base leading-tight transition-colors ${
                    selected
                      ? "border-brand-primary bg-brand-primary text-white"
                      : isToday
                        ? "border-brand-primary bg-card text-secondary-foreground"
                        : "border-transparent bg-card text-foreground hover:border-border"
                  }`}
                >
                  <span className="font-medium">{weekdayShort(column.date)}</span>
                  <span className="font-display text-xl font-bold">{column.date.day}</span>
                </button>
              );
            })}
          </div>
          <div role="tabpanel" id={panelId} aria-labelledby={tabId(phoneColumn.key)}>
            <WeekGrid columns={[phoneColumn]} todayKey={todayKey} />
          </div>
        </div>

        <div className="hidden md:block">
          <WeekGrid columns={columns} todayKey={todayKey} />
        </div>
      </div>
    </div>
  );
}

function buildColumns(
  days: DateTime[],
  groups: CalendarGroup[],
  occurrences: Event[],
  timeZone: string
): DayColumn[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const columns: DayColumn[] = days.map((date) => ({ date, key: dayKey(date), allDay: [], timed: [] }));
  for (const event of occurrences) {
    const start = zoned(event.start_time, timeZone);
    const end = event.end_time ? zoned(event.end_time, timeZone) : null;
    const group = byId.get(event.group_id);
    const style = blockStyle(group?.color ?? "var(--color-brand-primary)");
    const when =
      end && spansDays(start, end) ? `${formatDayTime(start)} – ${formatDayTime(end)}` : formatTime(start);
    const tooltip = `${when} · ${markedTitle(event)}${group ? ` · ${group.name}` : ""}`;
    const href = eventDetailHref(event);

    // A multi-day event is drawn once in every column it touches.
    for (const column of columns) {
      const segment = segmentOn(start, end, column.date);
      if (!segment) continue;
      const block: Block = {
        key: `${event.id}-${event.start_time}-${column.key}`,
        href,
        title: event.title,
        isCancelled: isCancelledOccurrence(event),
        time:
          segment.continuesBefore && segment.end ? `Until ${formatTime(segment.end)}` : formatTime(start),
        tooltip,
        style,
      };
      const placement = placeSegment(segment);
      if (placement.kind === "allDay") {
        column.allDay.push(block);
      } else {
        column.timed.push({ ...block, ...placement, lane: { lane: 0, laneCount: 1 } });
      }
    }
  }

  for (const column of columns) {
    // Source order is Tab and screen-reader order, so it follows the visual column.
    const sorted = [...column.timed].sort(
      (a, b) => a.topMinutes - b.topMinutes || b.durationMinutes - a.durationMinutes
    );
    const lanes = layoutLanes(sorted);
    column.timed = sorted.map((block, i) => ({ ...block, lane: lanes[i] }));
  }
  return columns;
}

function BlockTitle({ block }: { block: Block }) {
  return (
    <>
      {block.isCancelled && <strong className="font-bold">{CANCELLED_LABEL} </strong>}
      {block.title}
    </>
  );
}

const HOURS = gridHours();
// Room above the first hour line so the centred "6 AM" label clears the all-day row's border.
const GRID_INSET_PX = 14;
const GRID_HEIGHT_PX = (GRID_MINUTES / 60) * HOUR_HEIGHT_PX + GRID_INSET_PX;
const minutesToPx = (minutes: number) => (minutes / 60) * HOUR_HEIGHT_PX;
const gridTop = (minutes: number) => GRID_INSET_PX + minutesToPx(minutes);

function WeekGrid({ columns, todayKey }: { columns: DayColumn[]; todayKey: string }) {
  const template = { gridTemplateColumns: `5.5rem repeat(${columns.length}, minmax(0, 1fr))` };
  const todayTint = (key: string) => (key === todayKey ? "bg-brand-bg-light/50" : "");

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="grid border-b border-border" style={template}>
        <div aria-hidden="true" />
        {columns.map((column) => (
          <div
            key={column.key}
            className={`flex flex-col items-center border-l border-border py-2 text-base leading-tight ${todayTint(column.key)} ${
              column.key === todayKey ? "text-secondary-foreground" : "text-foreground"
            }`}
          >
            <span className="font-medium">{weekdayShort(column.date)}</span>
            <span
              className={`font-display text-2xl font-bold ${column.key === todayKey ? "text-brand-primary-text" : ""}`}
            >
              {column.date.day}
            </span>
            {column.key === todayKey && <span className="sr-only">Today</span>}
          </div>
        ))}
      </div>

      <div className="grid border-b border-border" style={template}>
        <div className="px-2 py-2 text-right font-mono text-base text-muted-foreground">All day</div>
        {columns.map((column) => (
          <div
            key={column.key}
            className={`flex min-h-14 flex-col gap-1 border-l border-border p-1 ${todayTint(column.key)}`}
          >
            {column.allDay.map((block) => (
              <Link
                key={block.key}
                href={block.href}
                title={block.tooltip}
                aria-label={block.tooltip}
                className="block min-h-11 truncate rounded-lg px-2 py-2 text-base font-semibold leading-snug"
                style={block.style}
              >
                <BlockTitle block={block} />
              </Link>
            ))}
          </div>
        ))}
      </div>

      <div className="grid" style={template}>
        <div className="relative" style={{ height: GRID_HEIGHT_PX }} aria-hidden="true">
          {HOURS.map(({ hour, label }) => (
            <span
              key={hour}
              className="absolute right-2 -translate-y-1/2 font-mono text-base text-muted-foreground"
              style={{ top: gridTop((hour - HOURS[0].hour) * 60) }}
            >
              {label}
            </span>
          ))}
        </div>
        {columns.map((column) => (
          <div
            key={column.key}
            className={`relative border-l border-border ${todayTint(column.key)}`}
            style={{ height: GRID_HEIGHT_PX }}
          >
            {HOURS.map(({ hour }) => (
              <div
                key={hour}
                aria-hidden="true"
                className="absolute inset-x-0 border-t border-border"
                style={{ top: gridTop((hour - HOURS[0].hour) * 60) }}
              />
            ))}
            {column.timed.map((block) => (
              <Link
                key={block.key}
                href={block.href}
                title={block.tooltip}
                aria-label={block.tooltip}
                className="absolute overflow-hidden rounded-lg border border-card px-1.5 py-0.5 text-base leading-tight shadow-sm"
                style={{
                  top: gridTop(block.topMinutes),
                  height: minutesToPx(block.durationMinutes),
                  minHeight: MIN_BLOCK_PX,
                  left: `calc(${(block.lane.lane / block.lane.laneCount) * 100}% + 2px)`,
                  width: `calc(${100 / block.lane.laneCount}% - 4px)`,
                  ...block.style,
                }}
              >
                <span className="block font-semibold">{block.time}</span>
                <span className="block">
                  <BlockTitle block={block} />
                </span>
              </Link>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
