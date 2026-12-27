"use client";

import { useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Rss, ChevronDown, Plus } from "lucide-react";
import { CancelledEventsDialog } from "@/components/events/CancelledEventsDialog";
import { CalendarViewSwitch } from "@/components/events/CalendarToolbar";
import { EventCalendarView } from "@/components/events/EventCalendarView";
import { EventListView } from "@/components/events/EventListView";
import { EventWeekView } from "@/components/events/EventWeekView";
import { SubscribeDialog, feedLinks, type SubscribeState } from "@/components/events/SubscribeDialog";
import {
  calendarViewReducer,
  initialCalendarViewState,
  shownView,
} from "@/components/events/calendarViewState";
import { useIsPhone } from "@/components/events/useIsPhone";
import { PageHeader } from "@/components/layout/PageHeader";
import { groupPath } from "@/lib/groups/active";
import { failureMessage } from "@/lib/errorCopy";
import { CANCELLED_EVENTS_LABEL, type Removal } from "@/lib/events/cancelled";
import { withoutRemoved } from "@/lib/events/cancelledNotices";
import { expandUpcomingEvents } from "@/lib/recurrence";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Event } from "@/lib/types";
import type { CoversById } from "@/lib/events/coverPhotoReads";
import type { EveryDateRead } from "@/lib/events/everyDateReads";
import type { ReplyRow } from "@/lib/events/replies";
import type { SpotsRead } from "@/lib/events/spots";

export type CalendarGroup = {
  id: string;
  name: string;
  color: string;
  /** The viewer holds the calendar permission in this group. */
  canManage: boolean;
};

interface EventsPageClientProps {
  /** The groups this page spans, in membership order. */
  groups: CalendarGroup[];
  allEvents: Event[];
  /** The cancelled events and dates the viewer took off their own calendar. */
  removals: readonly Removal[];
  /** The viewer has a cancelled event to restore, or it couldn't be read whether they do. */
  canRestore: boolean;
  /** The one group this is the calendar of; none for all of the viewer's groups. */
  pinnedGroupId?: string;
  /** The viewer's replies, for every date the list can show. */
  replies: ReplyRow[];
  /** The events whose quick Going opens their page; null when they couldn't be read. */
  formEventIds: readonly string[] | null;
  everyDateRead: EveryDateRead;
  spotsRead: SpotsRead;
  /** The cover photos List shows, by event id. */
  covers?: CoversById;
  readAt: string;
  userId: string;
  /** The org's zone, resolved by the server; every view formats in it. */
  timeZone: string;
}

type TokenResult = { token: string } | { error: string };

async function requestToken(): Promise<TokenResult> {
  try {
    const res = await fetch("/api/calendar/subscription-token", { method: "POST" });
    if (!res.ok) return { error: failureMessage("create your calendar link", res.status) };
    const { token } = (await res.json()) as { token: string };
    return { token };
  } catch {
    return { error: failureMessage("create your calendar link", "network") };
  }
}

export function EventsPageClient({
  groups,
  allEvents,
  removals,
  canRestore,
  pinnedGroupId,
  replies,
  formEventIds,
  everyDateRead,
  spotsRead,
  covers,
  readAt,
  userId,
  timeZone,
}: EventsPageClientProps) {
  const router = useRouter();
  const [viewState, dispatch] = useReducer(
    calendarViewReducer,
    groups.map((g) => g.id),
    initialCalendarViewState
  );
  const { visibleGroupIds } = viewState;
  const isPhone = useIsPhone();
  const view = shownView(viewState, isPhone);
  const [cancelledOpen, setCancelledOpen] = useState(false);
  const [switchUsed, setSwitchUsed] = useState(false);
  const viewSwitch = (
    <CalendarViewSwitch
      view={view}
      focusOnMount={switchUsed}
      onChange={(next) => {
        setSwitchUsed(true);
        dispatch({ type: "setView", view: next });
      }}
    />
  );

  // The token is hashed at rest and can't be re-read from the server, so it's
  // minted lazily on first use and cached only for this page view: every
  // choice shares one request, since a second mint would void the first link.
  const tokenRequest = useRef<Promise<TokenResult> | null>(null);
  function ensureToken(): Promise<TokenResult> {
    tokenRequest.current ??= requestToken().then((result) => {
      if ("error" in result) tokenRequest.current = null;
      return result;
    });
    return tokenRequest.current;
  }

  // The dialog opens on the choice itself, before the token arrives: a link
  // the person taps works on every device, where a jump after an awaited
  // request is blocked or goes nowhere without a webcal handler.
  const [feed, setFeed] = useState<{ name: string; groupId?: string } | null>(null);
  const [subscribeState, setSubscribeState] = useState<SubscribeState>({ status: "preparing" });
  // Every choice awaits the same token request, so results land in the order
  // the choices were made and the latest choice's links are the ones shown.
  async function openCalendarFeed(name: string, groupId?: string) {
    setFeed({ name, groupId });
    setSubscribeState({ status: "preparing" });
    const result = await ensureToken();
    setSubscribeState(
      "token" in result
        ? { status: "ready", links: feedLinks(window.location.origin, result.token, groupId) }
        : { status: "failed", message: result.error }
    );
  }

  const seriesById = useMemo(
    () => new Map(allEvents.map((e) => [e.id, e])),
    [allEvents]
  );

  const toggleGroup = (id: string) => dispatch({ type: "toggleGroup", id });
  const showAll = () => dispatch({ type: "showAll" });
  const anyHidden = visibleGroupIds.size < groups.length;

  // For the list view, expand recurring events from the ±1-year window and
  // keep upcoming occurrences of the visible groups.
  const upcomingVisible = useMemo(
    () =>
      withoutRemoved(
        expandUpcomingEvents(
          allEvents.filter((e) => visibleGroupIds.has(e.group_id)),
          timeZone,
          undefined,
          undefined,
          { cancelled: true }
        ),
        removals,
        timeZone
      ),
    [allEvents, removals, visibleGroupIds, timeZone]
  );

  // Add event targets a group whose calendar the viewer manages. One such visible group is a
  // direct link; several are a choice.
  const managedVisible = groups.filter((g) => g.canManage && visibleGroupIds.has(g.id));
  const newEventHref = (groupId: string, date?: string) =>
    groupPath(groupId, `/calendar/new${date ? `?date=${date}` : ""}`);
  const onDateClick =
    managedVisible.length === 1
      ? (date: string) => router.push(newEventHref(managedVisible[0].id, date))
      : undefined;

  const subscribeMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button variant="outline">
          <Rss aria-hidden="true" />
          Subscribe
          <ChevronDown aria-hidden="true" />
        </Button>
      } />
      <DropdownMenuContent align="end" className="w-72 rounded-2xl">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-base font-normal text-muted-foreground">
            A new link replaces your earlier one, and the earlier link stops working.
          </DropdownMenuLabel>
          {groups.length >= 2 && (
            <DropdownMenuItem className="min-h-11 text-base" onClick={() => openCalendarFeed("all my groups")}>
              All my groups
            </DropdownMenuItem>
          )}
          {groups.map((group) => (
            <DropdownMenuItem
              key={group.id}
              className="min-h-11 gap-2 text-base"
              onClick={() => openCalendarFeed(group.name, group.id)}
            >
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: group.color }}
              />
              {group.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const addEventAction =
    managedVisible.length === 1 ? (
      <Button nativeButton={false} render={<Link href={newEventHref(managedVisible[0].id)} />}>
        <Plus aria-hidden="true" />
        Add event
      </Button>
    ) : managedVisible.length > 1 ? (
      <DropdownMenu>
        <DropdownMenuTrigger render={
          <Button>
            <Plus aria-hidden="true" />
            Add event
            <ChevronDown aria-hidden="true" />
          </Button>
        } />
        <DropdownMenuContent align="end" className="w-60 rounded-2xl">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-base">Add to</DropdownMenuLabel>
            {managedVisible.map((group) => (
              <DropdownMenuItem
                key={group.id}
                className="min-h-11 gap-2 text-base"
                nativeButton={false}
                render={<Link href={newEventHref(group.id)} />}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: group.color }}
                />
                {group.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;
  // The list's empty state carries the single-group Add event link, so the
  // header leaves it out then.
  const listCreateHref = managedVisible.length === 1 ? newEventHref(managedVisible[0].id) : null;
  const listEmptyCarriesAdd =
    view === "list" && upcomingVisible.length === 0 && listCreateHref !== null;

  return (
    <div>
      <PageHeader
        title="Calendar"
        actions={
          <>
            {canRestore && (
              <Button variant="outline" onClick={() => setCancelledOpen(true)}>
                {CANCELLED_EVENTS_LABEL}
              </Button>
            )}
            {subscribeMenu}
            {!listEmptyCarriesAdd && addEventAction}
          </>
        }
      />

      {groups.length >= 2 && (
        <div role="group" className="mb-4 flex flex-wrap items-center gap-2" aria-label="Showing">
          <span className="mr-1 text-base font-semibold text-muted-foreground">Showing</span>
          {groups.map((group) => {
            const visible = visibleGroupIds.has(group.id);
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={visible}
                onClick={() => toggleGroup(group.id)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-base font-medium transition-colors ${
                  visible
                    ? "border-border bg-card text-foreground hover:bg-muted"
                    : "border-dashed border-border bg-transparent text-muted-foreground line-through hover:bg-muted"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: group.color }}
                />
                {group.name}
              </button>
            );
          })}
          {anyHidden && (
            <button
              type="button"
              onClick={showAll}
              className="inline-flex min-h-11 items-center rounded-full px-4 text-base font-semibold text-brand-primary-text hover:underline"
            >
              Show all
            </button>
          )}
        </div>
      )}

      {view === "month" && (
        <EventCalendarView
          groups={groups}
          events={allEvents}
          removals={removals}
          visibleGroupIds={visibleGroupIds}
          onDateClick={onDateClick}
          timeZone={timeZone}
          viewSwitch={viewSwitch}
          compact={isPhone}
        />
      )}
      {view === "week" && (
        <EventWeekView
          groups={groups}
          events={allEvents}
          removals={removals}
          visibleGroupIds={visibleGroupIds}
          timeZone={timeZone}
          viewSwitch={viewSwitch}
        />
      )}
      {view === "list" && (
        <EventListView
          groups={groups}
          events={upcomingVisible}
          replies={replies}
          formEventIds={formEventIds}
          everyDateRead={everyDateRead}
          spotsRead={spotsRead}
          covers={covers}
          readAt={readAt}
          userId={userId}
          createHref={listCreateHref}
          timeZone={timeZone}
          viewSwitch={viewSwitch}
          seriesById={seriesById}
        />
      )}

      <CancelledEventsDialog
        open={cancelledOpen}
        onOpenChange={setCancelledOpen}
        groupId={pinnedGroupId}
        timeZone={timeZone}
      />
      <SubscribeDialog
        feedName={feed?.name ?? null}
        state={subscribeState}
        onRetry={() => feed && openCalendarFeed(feed.name, feed.groupId)}
        onClose={() => setFeed(null)}
      />
    </div>
  );
}
