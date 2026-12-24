"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TellPeople } from "@/components/events/TellPeople";
import { KEEP_EDITING, noteTooLong, SAVE_CHANGES, TELL_QUESTION, TELL_START, type Tell } from "@/lib/events/tell";

/** The question after "Save changes", asked before anything is saved. Mount it anew for each save, so the choice starts on. */
export function TellChangeDialog({
  open,
  requestId,
  onClose,
  onSave,
}: {
  open: boolean;
  requestId: string;
  onClose: () => void;
  /** Null saves and tells nobody. */
  onSave: (tell: Tell | null) => Promise<void>;
}) {
  const [choice, setChoice] = useState(TELL_START);
  // A retry sends the same id, so the note a first try sent stays as it was.
  const [isSent, setIsSent] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={TELL_QUESTION}
      confirmLabel={SAVE_CHANGES}
      pendingLabel="Saving…"
      cancelLabel={KEEP_EDITING}
      confirmVariant="default"
      confirmDisabled={noteTooLong(choice)}
      onConfirm={() => {
        if (choice.isOn) setIsSent(true);
        return onSave(choice.isOn ? { note: choice.note.trim() || null, requestId } : null);
      }}
    >
      <TellPeople check="ask" choice={choice} onChange={setChoice} disabled={isSent} />
    </ConfirmDialog>
  );
}
