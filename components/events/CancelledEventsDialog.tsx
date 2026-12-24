"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ErrorState } from "@/components/states/ErrorState";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  CANCELLED_EVENTS_HELP,
  CANCELLED_EVENTS_LABEL,
  cancelledEventLine,
  NO_CANCELLED_EVENTS,
  type CancelledEventRow,
} from "@/lib/events/cancelled";
import { groupPath } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { dayKey, localToUTCISO } from "@/lib/time/zone";

/** The page of a row's date. A date moved to another day is found by the day it had in its series. */
export function cancelledEventHref(row: CancelledEventRow, timeZone: string): string {
  const base = `/calendar/${row.event_id}`;
  if (!row.occurrence_date) return groupPath(row.group_id, base);
  const shown =
    dayKey(row.starts_at, timeZone) === row.occurrence_date
      ? row.starts_at
      : localToUTCISO(`${row.occurrence_date}T12:00`, timeZone);
  return groupPath(row.group_id, `${base}?occurrence=${encodeURIComponent(shown)}`);
}

/** `groupId` is the one group listed; none lists all of the person's groups. */
export function CancelledEventsDialog({
  open,
  onOpenChange,
  groupId,
  timeZone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId?: string;
  timeZone: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{CANCELLED_EVENTS_LABEL}</DialogTitle>
          <DialogDescription className="text-base">{CANCELLED_EVENTS_HELP}</DialogDescription>
        </DialogHeader>
        <CancelledEventsList groupId={groupId} timeZone={timeZone} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted each time the dialog opens, so it always lists what can be restored now. */
export function CancelledEventsList({ groupId, timeZone }: { groupId?: string; timeZone: string }) {
  const [rows, setRows] = useState<CancelledEventRow[] | "loading" | "failed">("loading");

  const read = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await fetchAll((from, to) =>
      supabase
        .rpc("cancelled_events", groupId ? { _group_id: groupId } : {})
        .order("starts_at")
        .order("title")
        .order("event_id")
        .order("occurrence_date")
        .range(from, to),
    );
    if (error) logError("Failed to load the cancelled events", error);
    return error ? ("failed" as const) : (data as CancelledEventRow[]);
  }, [groupId]);

  useEffect(() => {
    let current = true;
    void read().then((next) => {
      if (current) setRows(next);
    });
    return () => {
      current = false;
    };
  }, [read]);

  if (rows === "loading") {
    return (
      <div className="space-y-2" role="status">
        <span className="sr-only">Loading cancelled events</span>
        {[0, 1].map((i) => (
          <div key={i} aria-hidden="true" className="h-16 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    );
  }
  if (rows === "failed") {
    return (
      <ErrorState
        thing="cancelled events"
        className="py-6"
        onRetry={() => {
          setRows("loading");
          void read().then(setRows);
        }}
      />
    );
  }
  if (rows.length === 0) return <p className="text-base text-muted-foreground">{NO_CANCELLED_EVENTS}</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card">
      {rows.map((row) => (
        <li key={`${row.event_id}-${row.occurrence_date}`}>
          <Link
            href={cancelledEventHref(row, timeZone)}
            className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold leading-snug break-words text-foreground">{row.title}</span>
              <span className="block text-base text-muted-foreground">{cancelledEventLine(row, timeZone)}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-brand-primary-text" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
