"use client";

import { ApprovalQueue } from "@/components/admin/ApprovalQueue";
import { useFamilyAnswers } from "@/components/admin/useFamilyAnswers";
import { requestsWaiting } from "@/lib/admin/requestsWaiting";
import { answerName, requestLine, type WaitingFamilyRequest } from "@/lib/family/links";
import { requestedOn } from "@/lib/groups/joinQueue";

/** Family requests that wait for a member without an account, answered for them by a church admin. */
export function PendingFamilyRequests({
  requests,
  onRemove,
  timeZone,
}: {
  requests: WaitingFamilyRequest[];
  onRemove: (id: string) => void;
  timeZone: string;
}) {
  const answers = useFamilyAnswers(onRemove);
  const withRequest = (act: (request: WaitingFamilyRequest) => void) => (id: string) => {
    const request = requests.find((r) => r.id === id);
    if (request) act(request);
  };

  return (
    <>
      <ApprovalQueue
        rows={requests.map((r) => ({
          id: r.id,
          title: requestLine(r),
          meta: `Requested ${requestedOn(r.created_at, timeZone)}`,
          approveName: answerName("Accept", r.asker),
          declineName: answerName("Decline", r.asker),
        }))}
        onApprove={withRequest((r) => void answers.accept(r))}
        onDecline={withRequest(answers.decline)}
        busyId={answers.busyId}
        emptyText={requestsWaiting(0)}
        approveLabel="Accept"
      />
      {answers.dialog}
    </>
  );
}
