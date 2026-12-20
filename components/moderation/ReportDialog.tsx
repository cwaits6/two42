"use client";

import { useState, type RefObject } from "react";
import { toast } from "sonner";
import { ReportedCopy } from "@/components/moderation/ReportedCopy";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { failureMessage } from "@/lib/errorCopy";
import { REPORT_NOTE_MAX, REPORT_SENT, type ReportKind } from "@/lib/reports/copy";

export interface ReportTarget {
  kind: ReportKind;
  id: string;
  /** The dialog's title, naming what is reported. */
  title: string;
  where: string;
  writer?: string | null;
  text?: string | null;
}

const NOTE_ID = "report-note";

/** Sends a report on a post, a comment or a profile. Open while `target` is set. */
export function ReportDialog({
  target,
  onClose,
  finalFocus,
}: {
  target: ReportTarget | null;
  onClose: () => void;
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const close = () => {
    if (sending) return;
    onClose();
    setNote("");
    setSent(false);
  };

  async function send() {
    if (!target) return;
    setSending(true);
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: target.kind, id: target.id, note: note.trim() || null }),
      });
      if (!response.ok) {
        toast.error(
          failureMessage("send the report", response.status, {
            403: "Couldn't send the report. You can't report your own post or page.",
            404: "Couldn't send the report. It may have been deleted.",
          }),
        );
        return;
      }
      setSent(true);
    } catch {
      toast.error(failureMessage("send the report", "network"));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          {sent && <DialogDescription className="text-base">{REPORT_SENT}</DialogDescription>}
        </DialogHeader>
        {target && !sent && (
          <>
            <ReportedCopy where={target.where} writer={target.writer} text={target.text} />
            <div className="space-y-2">
              <Label htmlFor={NOTE_ID}>Note</Label>
              <Textarea
                id={NOTE_ID}
                rows={3}
                maxLength={REPORT_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={sending}
              />
            </div>
          </>
        )}
        <DialogFooter>
          {sent ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={sending}>
                Cancel
              </Button>
              <Button onClick={send} disabled={sending}>
                {sending ? "Sending…" : "Send report"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
