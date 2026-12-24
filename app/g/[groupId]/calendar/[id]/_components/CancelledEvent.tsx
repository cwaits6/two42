"use client";

import { useState } from "react";
import { CancelActionDialog } from "@/components/events/CancelActionDialog";
import { Button } from "@/components/ui/button";
import type { CancelAction, CancelSubject } from "@/lib/events/cancelActions";
import {
  DATE_CANCELLED_LINE,
  EVENT_CANCELLED_LINE,
  REMOVE_LABEL,
  REMOVED_LINE,
  restoreLabel,
} from "@/lib/events/cancelled";
import type { Event } from "@/lib/types";
import { DeleteEventAction } from "../edit/DeleteEventAction";

export interface CancelledEventProps {
  /** What a restore is of; a removal of a whole event covers every cancelled date of it. */
  subject: CancelSubject;
  canRestore: boolean;
  /** What "Delete event" deletes; null for someone who can't. */
  deleting: { groupId: string; event: Event; occurrenceISO: string | null; cancelledRowId: string | null; timeZone: string } | null;
  isRemoved: boolean;
}

/** Stands where the reader's answer was: that it is cancelled, and what they can do about it. */
export function CancelledEvent({ subject, canRestore, deleting, isRemoved }: CancelledEventProps) {
  const [asking, setAsking] = useState<CancelAction | null>(null);
  return (
    <section aria-labelledby="cancelled-line" className="rounded-2xl border border-border bg-card p-6">
      <h2 id="cancelled-line" className="font-serif text-2xl font-medium leading-snug text-foreground">
        {subject.target === "date" ? DATE_CANCELLED_LINE : EVENT_CANCELLED_LINE}
      </h2>
      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {canRestore && (
          <Button className="h-auto min-h-12 whitespace-normal py-2" onClick={() => setAsking("restore")}>
            {restoreLabel(subject.target)}
          </Button>
        )}
        {isRemoved ? (
          <p className="text-base text-muted-foreground">{REMOVED_LINE}</p>
        ) : (
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal py-2" onClick={() => setAsking("remove")}>
            {REMOVE_LABEL}
          </Button>
        )}
        {deleting && <DeleteEventAction {...deleting} />}
      </div>
      <CancelActionDialog action={asking} subject={subject} onClose={() => setAsking(null)} />
    </section>
  );
}
