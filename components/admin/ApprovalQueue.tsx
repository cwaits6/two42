"use client";

import { Check, Inbox, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/states/EmptyState";

export interface ApprovalQueueRow {
  id: string;
  title: string;
  /** A short label beside the title, e.g. what kind of request it is. */
  tag?: string;
  subtitle?: string;
  /** A plain line about the request, e.g. where it came from. */
  note?: string;
  /** The requester's own words. */
  quote?: string;
  meta?: string;
  /** What a screen reader calls the row's buttons, where the label alone would not say whose request it is. */
  approveName?: string;
  declineName?: string;
}

interface ApprovalQueueProps {
  rows: ApprovalQueueRow[];
  onApprove: (id: string) => void;
  onDecline: (id: string) => void;
  /**
   * The row whose action is in flight. Every row's buttons stay disabled until
   * it settles: the caller holds one busy id, so a second action started meanwhile
   * would clear the first's and re-enable its row mid-request.
   */
  busyId: string | null;
  emptyText: string;
  approveLabel?: string;
  declineLabel?: string;
}

/** Presentational list of things an admin approves or declines; the caller owns the actions. */
export function ApprovalQueue({
  rows,
  onApprove,
  onDecline,
  busyId,
  emptyText,
  approveLabel = "Approve",
  declineLabel = "Decline",
}: ApprovalQueueProps) {
  if (rows.length === 0) {
    return <EmptyState icon={Inbox} message={emptyText} />;
  }

  return (
    <div className="space-y-4">
      {rows.map((row) => (
        <Card key={row.id}>
          <CardContent>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                {row.tag ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-xl font-semibold">{row.title}</p>
                    <Badge variant="secondary">{row.tag}</Badge>
                  </div>
                ) : (
                  <p className="text-xl font-semibold">{row.title}</p>
                )}
                {row.subtitle && (
                  <p className="break-words text-base text-muted-foreground">{row.subtitle}</p>
                )}
                {row.note && <p className="mt-1 break-words text-base text-foreground">{row.note}</p>}
                {row.quote && <p className="mt-2 break-words text-base italic">&ldquo;{row.quote}&rdquo;</p>}
                {row.meta && <p className="text-base text-muted-foreground mt-1">{row.meta}</p>}
              </div>
              <div className="flex gap-2 shrink-0">
                <Button
                  size="lg"
                  className="text-lg"
                  disabled={busyId !== null}
                  onClick={() => onApprove(row.id)}
                  aria-label={row.approveName}
                >
                  <Check className="mr-1 h-5 w-5" aria-hidden="true" />
                  {approveLabel}
                </Button>
                <Button
                  size="lg"
                  variant="destructive"
                  className="text-lg"
                  disabled={busyId !== null}
                  onClick={() => onDecline(row.id)}
                  aria-label={row.declineName}
                >
                  <X className="mr-1 h-5 w-5" aria-hidden="true" />
                  {declineLabel}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
