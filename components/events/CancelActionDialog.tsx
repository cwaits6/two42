"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { runCancelAction, type CancelAction, type CancelSubject } from "@/lib/events/cancelActions";
import { cancelCopy, removeCopy, restoreCopy } from "@/lib/events/cancelled";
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

  const confirm = async () => {
    if (!action) return;
    const failure = await runCancelAction(createClient(), action, subject);
    if (failure) {
      toast.error(failure);
      // A refusal means the event changed since the page was read; any other failure can be tried again here.
      if (failure !== copy.failed) {
        onClose();
        router.refresh();
      }
      return;
    }
    toast.success(copy.done);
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
      onConfirm={confirm}
    />
  );
}
