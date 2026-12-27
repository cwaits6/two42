import { ATTENDEE_LIST_ACTION, type AttendeeListBackend } from "@/data/attendeeList";
import type { EventDetail } from "@/data/backend";
import type { Event } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";

const ROWS = ["Name,Household,Answer,Note to the hosts", "Avery Sample,Sample Family,Going,", "Jordan Sample,Sample Family,Maybe,"];

/** A made-up file for whoever hosts the event; only the server builds the real one. */
export function createDemoAttendeeList({
  events,
  detail,
}: {
  events: Event[];
  /** The event as the signed-in person reads it on `date`; null when it isn't open to them. */
  detail: (event: Event, date: string) => Promise<EventDetail | null>;
}): AttendeeListBackend {
  return {
    async attendeeList(groupId, eventId, date) {
      const event = events.find((e) => e.id === eventId && e.group_id === groupId);
      const read = event ? await detail(event, date) : null;
      if (!event || !read?.access.canEdit) return { ok: false, message: failureMessage(ATTENDEE_LIST_ACTION, 403) };
      const title = event.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return { ok: true, fileName: `attendee-list-${title}-${date}.csv`, csv: `\uFEFF${ROWS.join("\r\n")}` };
    },
  };
}
