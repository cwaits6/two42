import { churchDay } from "@/lib/directory/contactDetails";
import { printedDate } from "@/lib/directory/print/contactList";
import { attendeeCsv, attendeeFileName, attendeeRows } from "@/lib/events/attendeeList/list";
import { paperList } from "@/lib/events/attendeeList/paper";
import { readAttendeeList } from "@/lib/events/attendeeList/read";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import type { Event } from "@/lib/types";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Plain words that name nobody: the apps show their own message for each status. */
const refuse = (status: 400 | 401 | 403 | 404 | 500, body: string) => new Response(body, { status, headers: NO_STORE });
const failed = () => refuse(500, "Couldn't make the attendee list");

/** A real day, as "YYYY-MM-DD". */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

/**
 * One date of an event's attendee list, for its hosts: a CSV file, or with `as=print` only what the
 * paper shows. Every read is the signed-in person's own, made now. The database is asked whether
 * they are a host before the reads and again after them: row security gives someone removed half
 * way fewer rows and no error, and the list would look complete.
 */
export async function GET(request: Request, { params }: { params: Promise<{ groupId: string; eventId: string }> }) {
  const { groupId, eventId } = await params;
  const user = await getOptionalUser();
  if (!user) return refuse(401, "Unauthorized");

  const query = new URL(request.url).searchParams;
  const date = query.get("date") ?? "";
  const as = query.get("as");
  if (!isUuid(groupId) || !isUuid(eventId) || !isDay(date) || (as !== null && as !== "print")) {
    return refuse(400, "Bad request");
  }

  const ids = { group: groupId, event: eventId };
  const supabase = await createClient();

  // Row security hides the event from someone outside the group, which would read as a deleted one.
  const member = await supabase.rpc("is_group_member", { _group_id: groupId });
  if (member.error) {
    logError("Attendee list membership check failed", member.error, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step: "is_group_member", ids });
    return failed();
  }
  if (member.data !== true) return refuse(403, "Forbidden");

  const { data: orgId, error: orgError } = await supabase.rpc("app_request_org_id");
  if (orgError || !orgId) {
    logError("Attendee list church lookup failed", orgError ?? { code: "no_org" }, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step: "app_request_org_id", ids });
    return failed();
  }

  const { data: event, error: eventError } = await supabase
    .from("events")
    .select("*")
    .eq("id", eventId)
    .eq("group_id", groupId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (eventError) {
    logError("Attendee list event read failed", eventError, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step: "events", ids });
    return failed();
  }
  if (!event) return refuse(404, "Not found");

  /** Null when this person is a host now. */
  const refusal = async (step: "host_before" | "host_after"): Promise<Response | null> => {
    const host = await supabase.rpc("can_manage_event", { _event_id: eventId });
    if (host.error) {
      logError("Attendee list host check failed", host.error, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step, ids });
      return failed();
    }
    return host.data === true ? null : refuse(403, "Forbidden");
  };
  const before = await refusal("host_before");
  if (before) return before;

  try {
    const made = await readAttendeeList({ orgId, event: event as Event, date, viewerId: user.id });
    const after = await refusal("host_after");
    if (after) return after;
    if (made === "gone") return refuse(404, "Not found");
    if (made === "failed") return failed();

    const { read, listing, labels } = made;
    if (as === "print") {
      const list = paperList(read, listing, labels, printedDate(churchDay(new Date(), read.timeZone)));
      return Response.json({ list }, { status: 200, headers: NO_STORE });
    }
    return new Response(attendeeCsv(attendeeRows(read, listing, labels)), {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${attendeeFileName(read)}"`,
      },
    });
  } catch (error) {
    logError("Attendee list could not be made", error, { route: "/api/groups/[groupId]/events/[eventId]/attendee-list", step: "build", ids });
    return failed();
  }
}
