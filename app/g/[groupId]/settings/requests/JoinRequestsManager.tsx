"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ApprovalQueue, type ApprovalQueueRow } from "@/components/admin/ApprovalQueue";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import {
  FROM_INVITE_LINK,
  NEW_PERSON_APPROVAL_NOTE,
  NEW_TO_TWO42_TAG,
  type AccessReviewReply,
} from "@/lib/groups/invites";
import { reviewErrorMessage } from "@/lib/groups/joining";
import type { PendingJoinRequestRow } from "@/lib/groups/joinQueue";
import { displayName } from "@/lib/names";
import { createClient } from "@/lib/supabase/client";
import { formatInZone } from "@/lib/time/zone";
import { logError } from "@/lib/log";

/** Someone new to two42 who asked through an invite link, as pending_group_access_requests() returns them. */
interface NewPersonRequest {
  id: string;
  created_at: string;
  name: string;
  email: string;
}

type WaitingRequest =
  | { kind: "member"; row: PendingJoinRequestRow }
  | { kind: "new"; row: NewPersonRequest };

export function JoinRequestsManager({
  groupId,
  groupName,
  emptyText,
  timeZone,
}: {
  groupId: string;
  groupName: string;
  emptyText: string;
  timeZone: string;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [requests, setRequests] = useState<WaitingRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    const [members, newPeople] = await Promise.all([
      supabase.rpc("pending_group_join_requests", { _group_id: groupId }),
      supabase.rpc("pending_group_access_requests", { _group_id: groupId }),
    ]);
    if (members.error || newPeople.error) {
      logError("Failed to load pending join requests", members.error ?? newPeople.error, { route: "/g/[groupId]/settings/requests" });
      setFailed(true);
      return;
    }
    const merged: WaitingRequest[] = [
      ...((members.data ?? []) as PendingJoinRequestRow[]).map((row): WaitingRequest => ({ kind: "member", row })),
      ...((newPeople.data ?? []) as NewPersonRequest[]).map((row): WaitingRequest => ({ kind: "new", row })),
    ];
    merged.sort((a, b) => a.row.created_at.localeCompare(b.row.created_at));
    setRequests(merged);
    setFailed(false);
  }, [supabase, groupId]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  function drop(id: string) {
    setRequests((prev) => prev && prev.filter((r) => r.row.id !== id));
    // The menu's waiting count is read on the server.
    router.refresh();
  }

  async function reviewMember(row: PendingJoinRequestRow, approve: boolean) {
    const { error } = await supabase.rpc("review_group_join_request", {
      _request_id: row.id,
      _approve: approve,
    });
    if (error) {
      toast.error(reviewErrorMessage(error.code));
      // Decided elsewhere already: the row no longer belongs in the list.
      if (error.code === "GJ004") drop(row.id);
      return;
    }
    toast.success(approve ? `${displayName(row)} joined ${groupName}.` : "Request declined.");
    drop(row.id);
  }

  async function reviewNewPerson(row: NewPersonRequest, approve: boolean) {
    let status = 0;
    let reply: AccessReviewReply | null = null;
    try {
      const res = await fetch(`/api/groups/${groupId}/requests/${row.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve }),
      });
      status = res.status;
      reply = (await res.json()) as AccessReviewReply;
    } catch {
      reply = null;
    }
    if (!reply || "error" in reply) {
      toast.error(reply && "error" in reply ? reply.error : reviewErrorMessage(undefined));
      if (status === 404) drop(row.id);
      return;
    }
    if (reply.outcome === "signup_sent") {
      toast.success(`Approved. ${row.name} will get an email to set up their account.`);
    } else if (reply.outcome === "church_admin") {
      toast.success(`Approved. A church admin will confirm ${row.name} next.`);
    } else {
      toast.success("Request declined.");
    }
    drop(row.id);
  }

  async function review(id: string, approve: boolean) {
    const request = requests?.find((r) => r.row.id === id);
    if (!request) return;
    setBusyId(id);
    try {
      if (request.kind === "member") await reviewMember(request.row, approve);
      else await reviewNewPerson(request.row, approve);
    } finally {
      setBusyId(null);
    }
  }

  if (failed) return <ErrorState thing="the requests" onRetry={loadRequests} />;
  if (requests === null) return <LoadingState thing="the requests" />;

  const requestedOn = (createdAt: string, fromInvite: boolean) =>
    [
      `Requested ${formatInZone(createdAt, timeZone, { month: "short", day: "numeric", year: "numeric" })}`,
      fromInvite ? FROM_INVITE_LINK : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const rows: ApprovalQueueRow[] = requests.map((r) =>
    r.kind === "member"
      ? {
          id: r.row.id,
          title: displayName(r.row),
          subtitle: r.row.email ?? undefined,
          meta: requestedOn(r.row.created_at, r.row.from_invite === true),
        }
      : {
          id: r.row.id,
          title: r.row.name,
          tag: NEW_TO_TWO42_TAG,
          subtitle: r.row.email,
          meta: requestedOn(r.row.created_at, true),
        },
  );

  return (
    <div className="space-y-4">
      {requests.some((r) => r.kind === "new") ? (
        <p className="text-base text-muted-foreground">{NEW_PERSON_APPROVAL_NOTE}</p>
      ) : null}
      <ApprovalQueue
        rows={rows}
        onApprove={(id) => review(id, true)}
        onDecline={(id) => review(id, false)}
        busyId={busyId}
        emptyText={emptyText}
      />
    </div>
  );
}
