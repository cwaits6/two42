import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getGroupMemberships, requireActiveGroup } from "@/lib/groups/server";
import { can } from "@/lib/groups/permissions";
import { EventsPageClient, type CalendarGroup } from "@/components/events/EventsPageClient";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import type { Event } from "@/lib/types";
import { getFormEventIds } from "@/lib/events/openingForm";
import { getEveryDateRead } from "@/lib/events/everyDateReads";
import { getSpotsRead } from "@/lib/events/eventSpots";
import { REPLY_COLUMNS, type ReplyRow } from "@/lib/events/replies";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { dayKey } from "@/lib/time/zone";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { logError } from "@/lib/log";

/**
 * The calendar at both levels. With `pinnedGroupId` it is that group's
 * calendar; without it, every group the viewer belongs to, each in its own
 * color. The membership list is the authority on which groups' events are
 * read; RLS enforces the same boundary underneath.
 */
export async function CalendarPage({ pinnedGroupId }: { pinnedGroupId?: string }) {
  const memberships = pinnedGroupId
    ? [await requireActiveGroup(pinnedGroupId)]
    : await getGroupMemberships();
  if (memberships.length === 0) redirect("/dashboard");

  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const groups: CalendarGroup[] = memberships.map((g) => ({
    id: g.id,
    name: g.name,
    color: g.color,
    canManage: can(g, "calendar"),
  }));

  const now = new Date();
  const oneYearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString();
  const oneYearAhead = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();

  // A bounded window: non-recurring events starting in it, plus recurring
  // anchors whose series overlaps it (the anchor may start years earlier).
  // The viewer's replies are one read that serves every date the list shows.
  const [{ data: allEventsRaw, error: allEventsError }, { data: replies, error: rsvpsError }, formEventIds, timeZone] = await Promise.all([
    supabase
      .from("events")
      .select("*")
      .in(
        "group_id",
        groups.map((g) => g.id)
      )
      .lte("start_time", oneYearAhead)
      .or(
        `start_time.gte.${oneYearAgo},` +
          `and(recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${oneYearAgo}))`
      )
      .order("start_time", { ascending: true })
      .limit(500),
    fetchAll((from, to) =>
      supabase
        .from("rsvps")
        .select(REPLY_COLUMNS)
        .eq("user_id", user.id)
        // As far back as the events above.
        .gte("occurrence_date", oneYearAgo.slice(0, 10))
        .order("id")
        .range(from, to),
    ),
    getFormEventIds(groups.map((g) => g.id)),
    getOrgTimeZone(),
  ]);
  // A failed read must not pass for an empty calendar or for no replies.
  if (allEventsError || rsvpsError) {
    logError("Failed to load the calendar", allEventsError ?? rsvpsError);
    return (
      <PageContainer size="wide">
        <PageHeader title="Calendar" />
        <ErrorState thing="the calendar" />
      </PageContainer>
    );
  }

  const allEvents = (allEventsRaw ?? []) as Event[];
  const managed = new Set(groups.filter((g) => g.canManage).map((g) => g.id));
  const [everyDateRead, spotsRead] = await Promise.all([
    getEveryDateRead(allEvents),
    getSpotsRead(allEvents, {
      // Far enough back for an event that runs over several days.
      from: dayKey(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString(), timeZone),
      to: dayKey(oneYearAhead, timeZone),
      now,
      isHost: (eventId) => managed.has(allEvents.find((e) => e.id === eventId)?.group_id ?? "") || null,
    }),
  ]);

  return (
    <PageContainer size="wide">
      <EventsPageClient
        groups={groups}
        allEvents={allEvents}
        replies={(replies ?? []) as ReplyRow[]}
        formEventIds={formEventIds}
        everyDateRead={everyDateRead}
        spotsRead={spotsRead}
        readAt={now.toISOString()}
        userId={user.id}
        timeZone={timeZone}
      />
    </PageContainer>
  );
}
