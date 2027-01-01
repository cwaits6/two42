"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  ACCEPT_FAILED,
  DECLINE_FAILED,
  declineForBody,
  declineTitle,
  REQUEST_ACCEPTED,
  REQUEST_DECLINED,
} from "@/lib/family/links";
import { acceptFamily, declineFamily } from "@/lib/family/reads";
import type { NameParts } from "@/lib/names";
import { logError } from "@/lib/log";

interface AnswerableRequest {
  id: string;
  asker: NameParts;
  /** The member without an account, whom the church admin answers for. */
  asked: NameParts;
}

/**
 * A church admin's Accept and Decline for a member without an account, the same
 * on Requests and in Edit member. `onSettled` is told of a request that is
 * answered, here or by someone else, and so leaves the list.
 */
export function useFamilyAnswers(onSettled: (requestId: string) => void) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [declining, setDeclining] = useState<AnswerableRequest | null>(null);

  /** True once nothing is left to answer. */
  async function answer(request: AnswerableRequest, accept: boolean): Promise<boolean> {
    setBusyId(request.id);
    const result = await (accept ? acceptFamily : declineFamily)(request.id);
    setBusyId(null);
    if (result.ok) {
      toast.success(accept ? REQUEST_ACCEPTED : REQUEST_DECLINED);
      onSettled(request.id);
      return true;
    }
    if (result.error) {
      logError("Failed to answer a family request", result.error, { ids: { request: request.id } });
    }
    toast.error(accept ? ACCEPT_FAILED : DECLINE_FAILED);
    if (result.gone) onSettled(request.id);
    return result.gone === true;
  }

  const dialog: ReactNode = (
    <ConfirmDialog
      open={declining !== null}
      onOpenChange={(open) => !open && setDeclining(null)}
      title={declining ? declineTitle(declining.asker) : ""}
      description={declining && declineForBody(declining.asker, declining.asked)}
      confirmLabel="Decline request"
      pendingLabel="Declining…"
      onConfirm={async () => {
        if (declining && (await answer(declining, false))) setDeclining(null);
      }}
    />
  );

  return { busyId, accept: (request: AnswerableRequest) => answer(request, true), decline: setDeclining, dialog };
}
