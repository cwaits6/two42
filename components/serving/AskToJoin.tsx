"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { TEAM_REQUEST_COPY, askFailure, cancelFailure } from "@/lib/serving/teamRequests";

interface AskToJoinProps {
  teamId: string;
  /**
   * When the person made the request that waits for an answer; null when none does. An object, so
   * each server render is told apart even when it holds the time the last one did.
   */
  request: { askedAt: string | null };
}

/**
 * Ask to join for a person who can ask, then Request sent with Cancel request
 * until someone answers. The functions it calls decide who may ask.
 */
export function AskToJoin({ teamId, request }: AskToJoinProps) {
  const [sentAt, setSentAt] = useState(request.askedAt);
  // A refresh can bring an answer; take it unless a call of this person's own is under way.
  const [seen, setSeen] = useState(request);
  const [busy, setBusy] = useState(false);
  if (request !== seen) {
    setSeen(request);
    if (!busy) setSentAt(request.askedAt);
  }
  const router = useRouter();
  const supabase = createClient();

  async function ask() {
    setBusy(true);
    const { data, error } = await supabase.rpc("team_join_request_ask", { _team_id: teamId });
    setBusy(false);
    if (error) toast.error(askFailure(error));
    else setSentAt(data);
    // Also after a refusal: the page may no longer offer the button.
    router.refresh();
  }

  async function cancel() {
    if (!sentAt) return;
    setBusy(true);
    const { error } = await supabase.rpc("team_join_request_cancel", { _team_id: teamId, _asked_at: sentAt });
    setBusy(false);
    if (error) {
      toast.error(cancelFailure(error));
    } else {
      setSentAt(null);
      toast.success(TEAM_REQUEST_COPY.cancelled);
    }
    router.refresh();
  }

  if (sentAt) {
    return (
      <section
        aria-labelledby="team-request-heading"
        className="mb-8 flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h2 id="team-request-heading" className="text-xl font-bold text-foreground">
            {TEAM_REQUEST_COPY.sent}
          </h2>
          <p className="mt-1 text-base text-muted-foreground">{TEAM_REQUEST_COPY.waiting}</p>
        </div>
        <Button variant="outline" size="lg" className="h-12 text-base" disabled={busy} onClick={cancel}>
          {TEAM_REQUEST_COPY.cancel}
        </Button>
      </section>
    );
  }

  return (
    <div className="mb-8 flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-base text-foreground">{TEAM_REQUEST_COPY.invite}</p>
      <Button size="lg" className="h-12 text-base" disabled={busy} onClick={ask}>
        {TEAM_REQUEST_COPY.ask}
      </Button>
    </div>
  );
}
