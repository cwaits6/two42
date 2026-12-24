"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Ban } from "lucide-react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import luxonPlugin from "@fullcalendar/luxon3";
import type { EventClickArg, EventContentArg, EventInput } from "@fullcalendar/core";
import type { DateClickArg } from "@fullcalendar/interaction";
import { blockStyle } from "@/components/events/blockStyle";
import { CalendarToolbar } from "@/components/events/CalendarToolbar";
import type { CalendarGroup } from "@/components/events/EventsPageClient";
import { eventDetailHref, expandVisibleEvents } from "@/components/events/visibleEvents";
import { CANCELLED_LABEL, type Removal } from "@/lib/events/cancelled";
import { isCancelledOccurrence } from "@/lib/events/cancelledNotices";
import type { Event } from "@/lib/types";

interface EventCalendarViewProps {
  groups: CalendarGroup[];
  events: Event[];
  /** The cancelled events and dates the viewer took off their own calendar. */
  removals: readonly Removal[];
  visibleGroupIds: ReadonlySet<string>;
  /** A day click creates an event when the viewer leads exactly one visible group. */
  onDateClick?: (date: string) => void;
  /** The org's zone, resolved by the server. The luxon plugin is what lets FullCalendar honour a named zone. */
  timeZone: string;
  viewSwitch: ReactNode;
  /** Phone width: one-letter weekday headers so seven columns fit. */
  compact: boolean;
}

// FullCalendar's own skin, mapped onto the palette. Its header toolbar is off:
// CalendarToolbar replaces it.
const THEME = [
  "[--fc-border-color:var(--border)]",
  "[--fc-page-bg-color:var(--card)]",
  "[--fc-neutral-bg-color:var(--muted)]",
  "[--fc-today-bg-color:color-mix(in_srgb,var(--color-brand-bg-light)_60%,transparent)]",
  "[--fc-highlight-color:color-mix(in_srgb,var(--color-brand-accent)_30%,transparent)]",
  "[&_.fc]:font-sans",
  "[&_.fc-col-header-cell]:py-2",
  "[&_.fc-col-header-cell-cushion]:text-base [&_.fc-col-header-cell-cushion]:font-semibold [&_.fc-col-header-cell-cushion]:text-muted-foreground",
  "[&_.fc-daygrid-day-number]:text-base [&_.fc-daygrid-day-number]:text-foreground",
  "[&_.fc-day-today_.fc-daygrid-day-number]:font-bold [&_.fc-day-today_.fc-daygrid-day-number]:text-brand-primary-text",
  "[&_.fc-day-other_.fc-daygrid-day-top]:opacity-100! [&_.fc-day-other_.fc-daygrid-day-number]:text-muted-foreground",
  "[&_.fc-daygrid-event]:cursor-pointer [&_.fc-daygrid-event]:rounded-md",
  "[&_.fc-daygrid-event]:flex! [&_.fc-daygrid-event]:min-h-11 [&_.fc-daygrid-event]:items-center",
  // Without a shrinkable main, the flex chip stops wrapping its text in a narrow cell.
  "[&_.fc-daygrid-event_.fc-event-main]:min-w-0 [&_.fc-daygrid-event_.fc-event-main]:flex-1",
].join(" ");

export default function EventCalendarView({
  groups,
  events,
  removals,
  visibleGroupIds,
  onDateClick,
  timeZone,
  viewSwitch,
  compact,
}: EventCalendarViewProps) {
  const router = useRouter();
  const calendarRef = useRef<FullCalendar>(null);
  const [title, setTitle] = useState("");

  const colors = useMemo(() => new Map(groups.map((g) => [g.id, g.color])), [groups]);

  const filteredEvents: EventInput[] = useMemo(() => {
    return expandVisibleEvents(events, visibleGroupIds, timeZone, removals).map((e) => {
      const color = colors.get(e.group_id) ?? "var(--color-brand-primary)";
      const style = blockStyle(color);
      return {
        id: e.id,
        title: e.title,
        start: e.start_time,
        end: e.end_time ?? undefined,
        backgroundColor: String(style.backgroundColor),
        borderColor: color,
        textColor: String(style.color),
        extendedProps: { event: e },
      };
    });
  }, [events, visibleGroupIds, timeZone, removals, colors]);

  const api = () => calendarRef.current?.getApi();

  const handleEventClick = (info: EventClickArg) => {
    router.push(eventDetailHref(info.event.extendedProps.event as Event));
  };

  const handleDateClick = (info: DateClickArg) => {
    if (!onDateClick) return;
    onDateClick(info.dateStr.split("T")[0]);
  };

  return (
    <div>
      <CalendarToolbar
        viewSwitch={viewSwitch}
        nav={{
          title,
          unit: "month",
          onPrev: () => api()?.prev(),
          onNext: () => api()?.next(),
          onToday: () => api()?.today(),
        }}
      />
      <div className={`overflow-hidden rounded-2xl border border-border bg-card p-2 md:p-4 ${THEME}`}>
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, interactionPlugin, luxonPlugin]}
          initialView="dayGridMonth"
          headerToolbar={false}
          datesSet={(arg) => setTitle(arg.view.title)}
          dayHeaderFormat={{ weekday: compact ? "narrow" : "short" }}
          timeZone={timeZone}
          events={filteredEvents}
          eventDisplay="block"
          eventContent={compact ? renderCompactEvent : renderEvent}
          eventClick={handleEventClick}
          dateClick={handleDateClick}
          selectable={!!onDateClick}
          height="auto"
        />
      </div>
    </div>
  );
}

const isCancelled = (arg: EventContentArg) => isCancelledOccurrence(arg.event.extendedProps.event as Event);

/** Time and title wrap inside the cell rather than being clipped mid-word. */
export function renderEvent(arg: EventContentArg) {
  return (
    <span className="block whitespace-normal px-1 py-0.5 text-sm leading-snug">
      {arg.timeText && <span className="font-semibold">{arg.timeText} </span>}
      {isCancelled(arg) && <span className="font-semibold">{CANCELLED_LABEL} </span>}
      {arg.event.title}
    </span>
  );
}

/** A phone's cell is too narrow for the word, so an icon stands in for it, and a long title stops at three lines. */
export function renderCompactEvent(arg: EventContentArg) {
  return (
    <span className="block whitespace-normal px-1 py-0.5 text-sm leading-snug">
      {arg.timeText && <span className="block font-semibold">{arg.timeText} </span>}
      <span className="line-clamp-3">
        {isCancelled(arg) && (
          <>
            <Ban className="mr-0.5 inline size-4 align-text-bottom" aria-hidden="true" />
            <span className="sr-only">{CANCELLED_LABEL} </span>
          </>
        )}
        {arg.event.title}
      </span>
    </span>
  );
}
