"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { TEAM_REQUEST_COPY, answerFailure, approvedLine, isNotWaiting } from "@/lib/serving/teamRequests";

export interface TeamJoinRequestRow {
  id: string;
  name: string;
  initials: string;
  avatarUrl: string | null;
  /** "Asked Sun, Nov 8" */
  asked: string;
}

interface TeamJoinRequestsProps {
  /** Oldest first. Null when they could not be read. */
  requests: TeamJoinRequestRow[] | null;
}

/**
 * The requests that wait on a team, for the people who can answer them.
 * Approve and Decline act at once; the first answer counts.
 */
export function TeamJoinRequests({ requests }: TeamJoinRequestsProps) {
  const [answered, setAnswered] = useState<readonly string[]>([]);
  // One answer at a time: a second started meanwhile would re-enable the first's row.
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const supabase = createClient();

  if (!requests) {
    return (
      <p role="status" className="mb-8 rounded-2xl border border-border bg-muted px-5 py-4 text-base text-foreground">
        {TEAM_REQUEST_COPY.notLoaded}
      </p>
    );
  }

  const waiting = requests.filter((request) => !answered.includes(request.id));
  if (waiting.length === 0) return null;

  async function answer(request: TeamJoinRequestRow, approve: boolean) {
    setBusy(true);
    const { error } = await supabase.rpc("team_join_request_answer", { _request_id: request.id, _approve: approve });
    setBusy(false);
    if (error) {
      toast.error(answerFailure(error));
      // Someone else answered first: the row goes, and the page reads the team again.
      if (!isNotWaiting(error)) return;
    } else {
      toast.success(approve ? approvedLine(request.name) : TEAM_REQUEST_COPY.declined);
    }
    setAnswered((ids) => [...ids, request.id]);
    router.refresh();
  }

  return (
    <section aria-labelledby="team-requests-heading" className="mb-8 rounded-2xl border border-border bg-card p-5">
      <h2 id="team-requests-heading" className="text-xl font-bold text-foreground">
        {TEAM_REQUEST_COPY.heading}
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {waiting.map((request) => (
          <li key={request.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar>
                {request.avatarUrl && <AvatarImage src={request.avatarUrl} alt="" />}
                <AvatarFallback className="bg-brand-warm text-xs font-semibold text-brand-primary-text">
                  {request.initials}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="break-words text-base font-semibold text-foreground">{request.name}</p>
                <p className="text-base text-muted-foreground">{request.asked}</p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                size="lg"
                className="h-12 text-base"
                disabled={busy}
                aria-label={`${TEAM_REQUEST_COPY.approve} ${request.name}`}
                onClick={() => answer(request, true)}
              >
                {TEAM_REQUEST_COPY.approve}
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="h-12 text-base"
                disabled={busy}
                aria-label={`${TEAM_REQUEST_COPY.decline} ${request.name}`}
                onClick={() => answer(request, false)}
              >
                {TEAM_REQUEST_COPY.decline}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
