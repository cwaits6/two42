"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AddToCalendarButton } from "@/components/events/AddToCalendarButton";
import { CalendarToolbar } from "@/components/events/CalendarToolbar";
import { CoverThumb } from "@/components/events/CoverThumb";
import { EveryDateControl } from "@/components/events/EveryDateControl";
import { RsvpControl } from "@/components/events/RsvpControl";
import { EmptyState } from "@/components/states/EmptyState";
import { CalendarDays, Clock, MapPin, Pencil, Plus } from "lucide-react";
import { groupPath } from "@/lib/groups/active";
import { groupTextColor } from "@/lib/groups/settings";
import { formatEventDate, formatEventRange, formatInZone } from "@/lib/time/zone";
import { notesWithMeeting, type MeetingDetails } from "@/lib/meetings";
import type { CalendarGroup } from "@/components/events/EventsPageClient";
import { eventRootId } from "@/lib/events/coHosts";
import type { CoversById } from "@/lib/events/coverPhotoReads";
import { everyDateStatuses } from "@/lib/events/everyDate";
import { CANCELLED_LABEL } from "@/lib/events/cancelled";
import { isCancelledOccurrence } from "@/lib/events/cancelledNotices";
import type { EveryDateRead } from "@/lib/events/everyDateReads";
import { opensForm, withEveryDatePicked, withGoingPicked } from "@/lib/events/questions";
import { everyDateRow, isWaiting, replyFor, replyKey, type ReplyRow } from "@/lib/events/replies";
import { dateSpots, type SpotSettings, type SpotsRead } from "@/lib/events/spots";
import type { Event } from "@/lib/types";

/** How many dates the list shows at first, and how many more each press adds. */
export const LIST_PAGE = 10;

interface EventListViewProps {
  groups: CalendarGroup[];
  events: Event[];
  /** The viewer's replies; each date shows the one for that date. */
  replies: ReplyRow[];
  /** The events whose quick Going opens their page; null when they couldn't be read. */
  formEventIds: readonly string[] | null;
  everyDateRead: EveryDateRead;
  /** The spots and waiting positions of every date the list can show. */
  spotsRead: SpotsRead;
  /** The events' cover photos, by event id. */
  covers?: CoversById;
  /** When the page was read, which decides whether replies have closed. */
  readAt: string;
  userId: string;
  /** The create link for the empty state, when the viewer manages the calendar of exactly one visible group. */
  createHref: string | null;
  /** The org's zone, resolved by the server; every time here is its wall clock. */
  timeZone: string;
  viewSwitch: ReactNode;
  /** Series anchors by id: a moved or edited date carries no meeting, spot limit or repeat of its own and uses its series'. */
  seriesById: ReadonlyMap<string, MeetingDetails & SpotSettings & Pick<Event, "recurrence_frequency" | "is_rsvp_enabled">>;
}

export function EventListView({
  groups,
  events,
  replies,
  formEventIds,
  everyDateRead,
  spotsRead,
  covers = {},
  readAt,
  userId,
  createHref,
  timeZone,
  viewSwitch,
  seriesById,
}: EventListViewProps) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const showGroupName = groups.length >= 2;
  const [shown, setShown] = useState(LIST_PAGE);
  // After "Show more dates", focus moves to the first date it added, so a
  // keyboard or screen reader lands on the new dates rather than the button.
  const titleLinks = useRef<(HTMLAnchorElement | null)[]>([]);
  const focusIndex = useRef<number | null>(null);
  useEffect(() => {
    if (focusIndex.current === null) return;
    titleLinks.current[focusIndex.current]?.focus();
    focusIndex.current = null;
  }, [shown]);

  if (events.length === 0) {
    return (
      <div>
        <CalendarToolbar viewSwitch={viewSwitch} />
        <EmptyState
          icon={CalendarDays}
          message="No upcoming events."
          action={
            createHref && (
              <Button nativeButton={false} render={<Link href={createHref} />}>
                <Plus aria-hidden="true" />
                Add event
              </Button>
            )
          }
        />
      </div>
    );
  }

  return (
    <div>
      <CalendarToolbar viewSwitch={viewSwitch} />
      <div className="space-y-4 overflow-visible">
        {events.slice(0, shown).map((event, index) => {
          const group = byId.get(event.group_id);
          const color = group?.color ?? "var(--color-brand-primary)";
          const textColor = group ? groupTextColor(group.color) : "var(--primary-foreground)";
          const month = formatInZone(event.start_time, timeZone, { month: "short" }).toUpperCase();
          const dayNum = formatInZone(event.start_time, timeZone, { day: "numeric" });
          const fullDate = formatEventDate(event.start_time, timeZone);
          const timeRange = formatEventRange(event.start_time, event.end_time, timeZone);

          // A recurring occurrence carries its date so the detail and edit
          // pages know which one is meant.
          const isSeriesOccurrence = !!event.recurrence_frequency && !event.series_id;
          const occurrenceParam = isSeriesOccurrence
            ? `?occurrence=${encodeURIComponent(event.start_time)}`
            : "";
          const viewHref = groupPath(event.group_id, `/calendar/${event.id}${occurrenceParam}`);
          const isCancelled = isCancelledOccurrence(event);
          const key = event.is_rsvp_enabled && !isCancelled ? replyKey(event, timeZone) : null;
          const editHref = groupPath(event.group_id, `/calendar/${event.id}/edit${occurrenceParam}`);
          const series = event.series_id ? (seriesById.get(event.series_id) ?? event) : event;
          const everyDate =
            key && series.recurrence_frequency && series.is_rsvp_enabled && everyDateRead.answers
              ? everyDateStatuses(everyDateRead.answers, key.eventId)
              : null;
          const everyOwn = everyDate?.[userId];
          // With a limit, only the date's own row says whether they have a spot.
          const rows = key && everyOwn && series.spot_limit == null ? [...replies, everyDateRow(key.eventId, userId, everyOwn)] : replies;
          const reply = key && { key, row: replyFor(rows, key, userId) };

          const cover = covers[eventRootId(event)];
          const dateTile = (
            <div
              className="shrink-0 flex h-16 w-16 flex-col items-center justify-center rounded-2xl shadow-sm"
              style={{ background: color, color: textColor }}
            >
              <span className="text-base font-bold tracking-widest leading-none">{month}</span>
              <span className="text-2xl font-bold font-display leading-tight">{dayNum}</span>
            </div>
          );

          return (
            <div
              key={`${event.id}-${event.start_time}`}
              className="relative overflow-visible rounded-2xl border border-border bg-card px-4 py-4 shadow-sm transition-all hover:border-brand-primary/30 hover:shadow-md"
            >
              <div
                className="absolute inset-x-0 top-0 h-1 rounded-t-2xl"
                style={{ backgroundColor: color }}
              />

              <div className="flex flex-col gap-4 md:flex-row md:items-start">
                {cover ? (
                  <div className="flex shrink-0 gap-3">
                    {dateTile}
                    <CoverThumb cover={cover} className="h-16" />
                  </div>
                ) : (
                  dateTile
                )}

                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={viewHref}
                          ref={(el) => {
                            titleLinks.current[index] = el;
                          }}
                          className="inline-flex min-h-11 min-w-11 items-center font-display text-xl font-bold leading-tight text-foreground hover:text-brand-primary-text"
                        >
                          {event.title}
                        </Link>
                        {isCancelled && (
                          <Badge variant="destructive" className="text-base">
                            {CANCELLED_LABEL}
                          </Badge>
                        )}
                        {showGroupName && group && (
                          <Badge
                            variant="secondary"
                            className="bg-brand-bg-light text-brand-primary-text border-brand-primary/20 text-base"
                          >
                            {group.name}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-base text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <CalendarDays className="h-4 w-4 shrink-0 text-brand-primary-light" />
                          <span>{fullDate}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 shrink-0 text-brand-primary-light" />
                          <span>{timeRange}</span>
                        </div>
                        {event.location && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex min-h-11 min-w-11 items-center gap-2 hover:text-brand-primary-text"
                          >
                            <MapPin className="h-4 w-4 shrink-0 text-brand-primary-light" />
                            <span className="truncate">{event.location}</span>
                          </a>
                        )}
                      </div>
                    </div>

                    {/* shrink-0 keeps this group from compressing and wrapping "Add to calendar" */}
                    <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        nativeButton={false}
                        render={<Link href={viewHref} />}
                      >
                        View
                      </Button>
                      {group?.canManage && !isCancelled && (
                        <Button
                          variant="outline"
                          size="sm"
                          nativeButton={false}
                          render={<Link href={editHref} />}
                        >
                          <Pencil aria-hidden="true" />
                          Edit
                        </Button>
                      )}
                      {!isCancelled && (
                        <div className="relative z-10 overflow-visible">
                          <AddToCalendarButton
                            instance={`event-list-${event.id}-${index}`}
                            eventTitle={event.title}
                            startTime={event.start_time}
                            endTime={event.end_time}
                            location={event.location}
                            description={notesWithMeeting(event.description, series)}
                            timeZone={timeZone}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {event.description && (
                    <p className="max-w-3xl text-base leading-relaxed text-muted-foreground line-clamp-2">
                      {event.description}
                    </p>
                  )}

                  {reply && (
                    <div className="max-w-md space-y-5 border-t border-border pt-3">
                      <RsvpControl
                        eventId={reply.key.eventId}
                        occurrenceDate={reply.key.date}
                        userId={userId}
                        currentStatus={reply.row?.status ?? null}
                        isWaiting={isWaiting(reply.row)}
                        fromSeries={reply.row?.from_series}
                        everyDateStatus={everyOwn}
                        spots={dateSpots(series, reply.key, spotsRead, { now: new Date(readAt), timeZone })}
                        formHref={opensForm(formEventIds, reply.key.eventId) ? withGoingPicked(viewHref) : undefined}
                      />
                      {everyDate && (
                        <EveryDateControl
                          eventId={reply.key.eventId}
                          userId={userId}
                          answers={(everyDateRead.answers ?? []).filter((a) => a.event_id === reply.key.eventId)}
                          timeZone={timeZone}
                          formHref={everyDateRead.askingIds.includes(reply.key.eventId) ? withEveryDatePicked(viewHref) : undefined}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {shown < events.length && (
        <div className="mt-6 flex justify-center">
          <Button
            variant="outline"
            onClick={() => {
              focusIndex.current = shown;
              setShown(shown + LIST_PAGE);
            }}
          >
            Show more dates
          </Button>
        </div>
      )}
    </div>
  );
}
