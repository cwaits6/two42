"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { Mail } from "lucide-react";
import { formatServingDate } from "@/lib/serving/dates";

interface EmailTeamButtonProps {
  teamId: string;
  teamName: string;
  openDates: string[];
  /** Today in the church's time zone, "YYYY-MM-DD" */
  today: string;
  /** How many people a push or an email reaches; null when the count could not be read. */
  emailReach: number | null;
}

export const ASK_TEAM = "Ask the team";

export const ASK_NOTE_HELP = "The whole note shows on the team's page until these dates pass or you send a newer one.";

export const ASK_UNCONFIRMED = "We couldn't confirm that anyone got it. Let them know the open dates.";

/**
 * The dialog's wording for a reach; it names a number only when it has one.
 * `nobody` is a counted zero, never a count that could not be read.
 */
export function emailReachCopy(emailReach: number | null): { intro: string; send: string; nobody: boolean } {
  const rest = "will get the open dates below, on their phone or by email.";
  if (emailReach === null) return { intro: `Everyone on the team ${rest}`, send: "Send", nobody: false };
  const members = `${emailReach} member${emailReach !== 1 ? "s" : ""}`;
  return { intro: `Everyone on the team (${members}) ${rest}`, send: `Send to ${members}`, nobody: emailReach === 0 };
}

/**
 * The toast once the open dates are out. `sent` counts the people told by a
 * push or by an email, `queued` the ones whose email waits for the daily
 * limit to reset, `unsent` the ones who were not told. `unconfirmed` is a send
 * that told nobody for sure, where a push may have reached someone.
 */
export function emailSentCopy(sent: number, queued = 0, unsent = 0, unconfirmed = false): string {
  if (unconfirmed) return ASK_UNCONFIRMED;
  let text = `Sent to ${sent} team member${sent !== 1 ? "s" : ""}.`;
  if (queued > 0) text += ` ${queued} more go out when the daily email limit resets.`;
  if (unsent > 0) text += ` ${unsent} didn't get it. Let them know the open dates.`;
  return text;
}

/**
 * Previews the team's open dates, then sends them to every team member, on
 * their phone or by email. A failed send leaves the dialog open with its text.
 */
export function EmailTeamButton({
  teamId,
  teamName,
  openDates,
  today,
  emailReach,
}: EmailTeamButtonProps) {
  const copy = emailReachCopy(emailReach);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const router = useRouter();

  async function send() {
    setSending(true);
    try {
      const res = await fetch("/api/serving/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: teamId, message: message.trim() || undefined }),
      });

      if (res.ok) {
        const data = await res.json();
        const text = emailSentCopy(data.sent, data.queued, data.unsent, data.unconfirmed === true);
        if (data.unsent > 0 || data.unconfirmed) toast.warning(text);
        else toast.success(text);
        setOpen(false);
        setMessage("");
        router.refresh();
      } else {
        toast.error(failureMessage("ask the team", res.status));
      }
    } catch {
      toast.error(failureMessage("ask the team", "network"));
    } finally {
      setSending(false);
    }
  }

  const allCovered = openDates.length === 0;

  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={allCovered}
        aria-describedby={allCovered ? "email-team-reason" : undefined}
      >
        <Mail aria-hidden="true" />
        {ASK_TEAM}
      </Button>
      {allCovered && (
        <p id="email-team-reason" className="text-base text-muted-foreground">
          Every date is covered.
        </p>
      )}

      <Dialog open={open} onOpenChange={(o) => !sending && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ask {teamName}</DialogTitle>
          </DialogHeader>

          {copy.nobody ? (
            <p className="text-base text-foreground bg-muted border border-border rounded-md px-3 py-2">
              No one on this team can be reached by phone or email yet. Add
              people under Team members on this page first.
            </p>
          ) : (
            <p className="text-base text-muted-foreground">{copy.intro}</p>
          )}

          <ul className="text-base list-disc pl-5 space-y-0.5 max-h-40 overflow-y-auto">
            {openDates.map((d) => (
              <li key={d}>{formatServingDate(d, today)}</li>
            ))}
          </ul>

          <div className="space-y-2">
            <Label htmlFor="broadcast-message">Add a personal note</Label>
            <Textarea
              id="broadcast-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={1000}
              aria-describedby="broadcast-message-help"
            />
            <p id="broadcast-message-help" className="text-base text-muted-foreground">
              {ASK_NOTE_HELP}
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              disabled={sending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={sending || copy.nobody}
              onClick={send}
            >
              {sending ? "Sending…" : copy.send}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
