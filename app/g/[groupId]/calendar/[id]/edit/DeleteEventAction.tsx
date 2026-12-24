"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/errorCopy";
import { groupPath } from "@/lib/groups/active";
import { countUpcomingOccurrences } from "@/lib/recurrence";
import { createClient } from "@/lib/supabase/client";
import { formatEventDate } from "@/lib/time/zone";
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

  const run = async (deleting: Promise<boolean>, thing: string, done: string) => {
    if (!(await deleting)) {
      toast.error(failureMessage(`delete ${thing}`));
      return;
    }
    toast.success(done);
    router.push(groupPath(groupId, "/calendar"));
  };
  const runDate = (deleting: Promise<boolean>) => run(deleting, "this date", "Date deleted.");

  const deleteDate = async () => {
    if (!occurrenceISO) return;
    await runDate(
      cancelledRowId
        ? cancelMovedDate(supabase, cancelledRowId, groupId)
        : cancelOccurrence(supabase, event, occurrenceISO)
    );
  };
  // Deleting a moved date's row would bring back the series date it replaced.
  const deleteAll = () =>
    isMovedDate(event)
      ? runDate(cancelMovedDate(supabase, event.id, groupId))
      : run(deleteEvent(supabase, event.id, groupId), "the event", "Event deleted.");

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
        onDeleteDate={deleteDate}
        onDeleteAll={deleteAll}
      />
    </>
  );
}
