import { createServiceClient } from "@/lib/supabase/server";
import { calendarEntries, generateSingleEventICS, subscriptionWindow } from "@/lib/calendar/ics";
import {
  hashSubscriptionToken,
  subscriptionTokenExpiryDate,
} from "@/lib/calendar/subscription-token";
import { dateState, isShown } from "@/lib/events/cancelled";
import { withoutRemoved } from "@/lib/events/cancelledNotices";
import type { Event } from "@/lib/types";
import type { MeetingFields } from "@/lib/meetings";
import { isMemberRole } from "@/lib/roles";
import { orgTimeZoneById } from "@/lib/time/orgZone";
import { calendarSharingByGroup, keepOutFor } from "@/lib/calendar/keepOut";
import type { SharingColumns } from "@/lib/calendar/sharing";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");

  // Require a valid subscription token
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!token || !uuidRegex.test(token)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabase = await createServiceClient();

  // org-anchor: the subscription-token row is the org anchor for this
  // bearer-token flow.
  // The token row is the org anchor for this unauthenticated flow: org_id is
  // stamped at issuance by the authenticated client's DEFAULT, so every query
  // below filters on it.
  const { data: sub, error: subError } = await supabase
    .from("calendar_subscription_tokens")
    .select("id, user_id, org_id, expires_at")
    .eq("token_hash", hashSubscriptionToken(token))
    .single();

  if (subError && subError.code !== "PGRST116") {
    logError("Event ICS token lookup failed", subError, { route: "/api/events/[id]/ics" });
  }

  if (!sub || new Date(sub.expires_at) < new Date()) {
    return new Response("Unauthorized", { status: 401 });
  }

  // The service client bypasses RLS, so re-check membership here:
  // events are only visible to member roles (see "Members can view all
  // events" policy). A token minted by a pending, deleted, or otherwise
  // non-member profile must not grant access to arbitrary events by UUID.
  // The role check alone was insufficient once org_id landed: role answers
  // *who* may fetch, org_id answers *whose* events — both lookups are scoped
  // to the token row's org.
  const { data: owner, error: ownerError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", sub.user_id)
    .eq("org_id", sub.org_id)
    .single();

  // A real (non-PGRST116) failure here is a transient DB error, not an
  // absent or non-member owner — 401 is terminal to a calendar client while
  // 500 is retryable, so the two must not collapse into the same response.
  if (ownerError && ownerError.code !== "PGRST116") {
    logError(
      "Failed to look up token owner's profile",
      ownerError,
      { route: "/api/events/[id]/ics" },
    );
    return new Response("Something went wrong", { status: 500 });
  }

  if (!owner || !isMemberRole(owner.role)) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Sliding expiration — see subscriptionTokenExpiryDate() for policy. Runs
  // only after the owner passed the role check above: a token minted by a
  // pending or deleted profile must not keep renewing itself.
  const { error: expiryError } = await supabase
    .from("calendar_subscription_tokens")
    .update({ expires_at: subscriptionTokenExpiryDate() })
    .eq("id", sub.id)
    .eq("org_id", sub.org_id);

  if (expiryError) {
    logError(
      "Failed to extend calendar subscription expiry",
      expiryError,
      { route: "/api/events/[id]/ics" },
    );
  }

  // A cross-org event id falls out as "not found" — the 404 below is the
  // correct answer (a distinguishing status would be an org-existence oracle).
  // A deleted date is not found either: there is nothing to put on a calendar.
  const { data: event, error } = await supabase
    .from("events")
    .select("*")
    .eq("id", id)
    .eq("org_id", sub.org_id)
    .single();

  if (error || !event || dateState(event as Event, event.start_time) === "deleted") {
    return new Response("Event not found", { status: 404 });
  }

  const typedEvent = event as Event;

  // The service client bypasses the group boundary, so the owner's
  // membership of the event's group is re-checked here; a non-member gets
  // the same 404 as a cross-org id.
  const { data: membership, error: membershipError } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("org_id", sub.org_id)
    .eq("profile_id", sub.user_id)
    .eq("group_id", typedEvent.group_id)
    .maybeSingle();
  if (membershipError) {
    logError(
      "Failed to check group membership for event ICS",
      membershipError,
      { route: "/api/events/[id]/ics" },
    );
    return new Response("Something went wrong", { status: 500 });
  }
  if (!membership) {
    return new Response("Event not found", { status: 404 });
  }

  // An exception row follows its series anchor's meeting and calendar sharing.
  let meeting: MeetingFields | null = typedEvent;
  let sharingSource: SharingColumns = typedEvent;
  if (typedEvent.series_id) {
    const { data: anchor, error: anchorError } = await supabase
      .from("events")
      .select(
        "meeting_url, meeting_id, meeting_passcode, meeting_show_on_dashboard, meeting_lead_minutes, calendar_meeting_details, calendar_event_notes, calendar_event_location"
      )
      .eq("id", typedEvent.series_id)
      .eq("org_id", sub.org_id)
      .eq("group_id", typedEvent.group_id)
      .maybeSingle();
    if (anchorError) {
      logError(
        "Failed to fetch series meeting for event ICS",
        anchorError,
        { route: "/api/events/[id]/ics" },
      );
      return new Response("Something went wrong", { status: 500 });
    }
    meeting = anchor;
    if (anchor) sharingSource = anchor;
  }

  // The owner's own removals only. The subscription stays valid and empty, and
  // fills again after a restore.
  const { data: removals, error: removalsError } = await fetchAll((from, to) =>
    supabase
      .from("event_removals")
      .select("event_id, occurrence_date")
      .eq("org_id", sub.org_id)
      .eq("profile_id", sub.user_id)
      .eq("event_id", typedEvent.series_id ?? typedEvent.id)
      .order("id")
      .range(from, to)
  );
  if (removalsError) {
    logError("Failed to fetch the owner's removals for event ICS", removalsError, { route: "/api/events/[id]/ics" });
    return new Response("Something went wrong", { status: 500 });
  }
  const timeZone = await orgTimeZoneById(supabase, sub.org_id);

  // A subscription to a series lists its dates in the window, without the
  // deleted ones and with the moved ones at their new times.
  const cancelled = { cancelled: true };
  let entries = withoutRemoved(
    isShown(typedEvent, typedEvent.start_time, cancelled) ? [typedEvent] : [],
    removals ?? [],
    timeZone
  ).map((shown) => ({ event: shown, uid: shown.id }));
  if (!typedEvent.series_id && typedEvent.recurrence_frequency) {
    const { data: exceptions, error: exceptionsError } = await fetchAll((from, to) =>
      supabase
        .from("events")
        .select("*")
        .eq("series_id", typedEvent.id)
        .eq("org_id", sub.org_id)
        .eq("group_id", typedEvent.group_id)
        .order("id")
        .range(from, to)
    );
    if (exceptionsError) {
      logError(
        "Failed to fetch moved and deleted dates for event ICS",
        exceptionsError,
        { route: "/api/events/[id]/ics" },
      );
      return new Response("Something went wrong", { status: 500 });
    }
    const { start, end } = subscriptionWindow();
    entries = calendarEntries(
      [typedEvent, ...((exceptions ?? []) as Event[])],
      timeZone,
      start,
      end,
      removals ?? []
    );
  }

  let sharing: Awaited<ReturnType<typeof calendarSharingByGroup>>;
  try {
    sharing = await calendarSharingByGroup(supabase, sub.org_id, [typedEvent.group_id]);
  } catch (err) {
    logError(
      "Failed to load calendar subscription settings for event ICS",
      err,
      { route: "/api/events/[id]/ics" },
    );
    return new Response("Something went wrong", { status: 500 });
  }

  let icsString: string;
  try {
    icsString = generateSingleEventICS(entries, meeting, (event) =>
      keepOutFor(sharing, event, sharingSource)
    );
  } catch (err) {
    logError("ICS generation failed", err, {
      route: "/api/events/[id]/ics",
      ids: { org: sub.org_id, event: id },
    });
    return new Response("Failed to generate calendar file", { status: 500 });
  }

  return new Response(icsString, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=300",
    },
  });
}
