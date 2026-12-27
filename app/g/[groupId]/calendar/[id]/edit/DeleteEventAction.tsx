"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/errorCopy";
import { groupPath } from "@/lib/groups/active";
import { cleanUpEventPhotos } from "@/lib/events/coverPhotoActions";
import { DONE_NOT_ALL_TOLD, type Tell } from "@/lib/events/tell";
import { actAndTell } from "@/lib/events/tellActions";
import { countUpcomingOccurrences } from "@/lib/recurrence";
import { createClient } from "@/lib/supabase/client";
import { dayKey, formatEventDate } from "@/lib/time/zone";
import type { Event } from "@/lib/types";
import { DeleteEventDialog } from "./DeleteEventDialog";
import { cancelMovedDate, cancelOccurrence, deleteEvent } from "./deleteEvent";
import { isMovedDate } from "./eventUpdate";

/** "Delete event" with its questions, for the edit form and the page of a cancelled event. */
export function DeleteEventAction({
  groupId,
  event,
  occurrenceISO,
  cancelledRowId = null,
  timeZone,
  size,
  className,
}: {
  groupId: string;
  event: Event;
  /** The date it was opened for, on a repeating event. */
  occurrenceISO: string | null;
  /** The row a cancelled date of a repeating event is held on; deleting the date deletes that. */
  cancelledRowId?: string | null;
  timeZone: string;
  size?: "default" | "lg";
  className?: string;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [open, setOpen] = useState(false);
  const isSeries = !!event.recurrence_frequency && !event.series_id;
  const upcomingCount = useMemo(() => countUpcomingOccurrences(event, timeZone), [event, timeZone]);

  const dateSubject = cancelledRowId
    ? { eventId: cancelledRowId }
    : { eventId: event.id, date: occurrenceISO && dayKey(occurrenceISO, timeZone) };
  const allSubject = { eventId: event.id };

  const run = async (
    subject: typeof dateSubject,
    tell: Tell | null,
    silently: () => Promise<boolean>,
    thing: string,
    done: string,
    isWholeEvent = false
  ) => {
    const result = tell
      ? await actAndTell({ action: "delete", ...subject }, tell)
      : { ok: await silently(), missed: false };
    if (!result.ok) {
      toast.error(failureMessage(`delete ${thing}`));
      return;
    }
    // Its cover photo's file went to the clean-up with it.
    if (isWholeEvent) void cleanUpEventPhotos();
    if (result.missed) toast.warning(DONE_NOT_ALL_TOLD);
    else toast.success(done);
    router.push(groupPath(groupId, "/calendar"));
  };

  const deleteDate = async (tell: Tell | null) => {
    if (!occurrenceISO) return;
    const silently = () =>
      cancelledRowId
        ? cancelMovedDate(supabase, cancelledRowId, groupId)
        : cancelOccurrence(supabase, event, occurrenceISO);
    await run(dateSubject, tell, silently, "this date", "Date deleted.");
  };
  // Deleting a moved date's row would bring back the series date it replaced.
  const deleteAll = (tell: Tell | null) =>
    isMovedDate(event)
      ? run(allSubject, tell, () => cancelMovedDate(supabase, event.id, groupId), "this date", "Date deleted.")
      : run(allSubject, tell, () => deleteEvent(supabase, event.id, groupId), "the event", "Event deleted.", true);

  return (
    <>
      <Button type="button" size={size} variant="destructive" className={className} onClick={() => setOpen(true)}>
        Delete event
      </Button>
      <DeleteEventDialog
        open={open}
        onOpenChange={setOpen}
        series={isSeries ? { upcomingCount } : null}
        occurrenceLabel={isSeries && occurrenceISO ? formatEventDate(occurrenceISO, timeZone) : null}
        dateSubject={dateSubject}
        allSubject={allSubject}
        onDeleteDate={deleteDate}
        onDeleteAll={deleteAll}
      />
    </>
  );
}
