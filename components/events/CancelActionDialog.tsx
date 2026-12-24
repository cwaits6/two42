"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TellPeople } from "@/components/events/TellPeople";
import { useTell } from "@/components/events/useTell";
import { runCancelAction, type CancelAction, type CancelSubject } from "@/lib/events/cancelActions";
import { cancelCopy, removeCopy, restoreCopy } from "@/lib/events/cancelled";
import { DONE_NOT_ALL_TOLD } from "@/lib/events/tell";
import { createClient } from "@/lib/supabase/client";

/** The question before a cancel, a restore or a removal, and what each says when it is done or refused. */
export function CancelActionDialog({
  action,
  subject,
  dateLabel = "",
  onClose,
  onDone,
}: {
  /** The question asked; null keeps the dialog closed. */
  action: CancelAction | null;
  subject: CancelSubject;
  /** The date a cancel of one date names, in words. */
  dateLabel?: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const router = useRouter();
  const copy =
    action === "restore"
      ? restoreCopy(subject.target)
      : action === "remove"
        ? removeCopy(subject.target)
        : cancelCopy(subject.target, dateLabel);

  const telling = useTell(
    action && action !== "remove"
      ? { action, eventId: subject.eventId, date: subject.target === "date" ? subject.date : null }
      : null,
  );

  const confirm = async () => {
    if (!action) return;
    const { failure, missed } = await runCancelAction(createClient(), action, subject, telling.tell());
    if (failure) {
      toast.error(failure);
      // A refusal means the event changed since the page was read; any other failure can be tried again here.
      if (failure !== copy.failed) {
        onClose();
        router.refresh();
      }
      return;
    }
    if (missed) toast.warning(DONE_NOT_ALL_TOLD);
    else toast.success(copy.done);
    onClose();
    onDone?.();
    router.refresh();
  };

  return (
    <ConfirmDialog
      open={action !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={copy.title}
      description={copy.text}
      confirmLabel={copy.confirm}
      pendingLabel={copy.saving}
      cancelLabel={copy.keep}
      confirmVariant={action === "cancel" ? "destructive" : "default"}
      confirmDisabled={action !== "remove" && telling.isHeld}
      onConfirm={confirm}
    >
      {action !== "remove" && <TellPeople check={telling.check} choice={telling.choice} onChange={telling.setChoice} disabled={telling.isSent} />}
    </ConfirmDialog>
  );
}
