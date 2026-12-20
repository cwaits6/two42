"use client";

import type { RefObject } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { blockBody, blockTitle } from "@/lib/reports/copy";

/** Asks before blocking a person; the caller blocks in `onConfirm` and closes it once that succeeds. */
export function BlockDialog({
  name,
  open,
  messagesOn,
  onOpenChange,
  onConfirm,
  finalFocus,
}: {
  /** The name they go by. */
  name: string;
  open: boolean;
  messagesOn: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={blockTitle(name)}
      description={blockBody(messagesOn)}
      confirmLabel="Block"
      pendingLabel="Blocking…"
      onConfirm={onConfirm}
      finalFocus={finalFocus}
    />
  );
}
