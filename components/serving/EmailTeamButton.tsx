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
  /** How many people the email reaches; null when the count could not be read. */
  emailReach: number | null;
}

/**
 * The dialog's wording for a reach; it names a number only when it has one.
 * `nobody` is a counted zero, never a count that could not be read.
 */
export function emailReachCopy(emailReach: number | null): { everyone: string; send: string; nobody: boolean } {
  if (emailReach === null) return { everyone: "Everyone on the team", send: "Send", nobody: false };
  const members = `${emailReach} member${emailReach !== 1 ? "s" : ""}`;
  return { everyone: `Everyone on the team (${members})`, send: `Send to ${members}`, nobody: emailReach === 0 };
}

/**
 * The toast once the email is out; `queued` are the ones that wait for the
 * daily email limit to reset, `unsent` the ones that could not be kept for it.
 */
export function emailSentCopy(sent: number, queued = 0, unsent = 0): string {
  let text = `Email sent to ${sent} team member${sent !== 1 ? "s" : ""}.`;
  if (queued > 0) text += ` ${queued} more go out when the daily email limit resets.`;
  if (unsent > 0) text += ` ${unsent} didn't get it. Let them know the open dates.`;
  return text;
}

/**
 * Leader broadcast: previews the open dates the email will list, then sends
 * every team member a message with one-tap signup links.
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
        const text = emailSentCopy(data.sent, data.queued, data.unsent);
        if (data.unsent > 0) toast.warning(text);
        else toast.success(text);
        setOpen(false);
        setMessage("");
        router.refresh();
      } else {
        toast.error(failureMessage("email the team", res.status));
      }
    } catch {
      toast.error(failureMessage("email the team", "network"));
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
        Email the team
      </Button>
      {allCovered && (
        <p id="email-team-reason" className="text-base text-muted-foreground">
          Every date is covered.
        </p>
      )}

      <Dialog open={open} onOpenChange={(o) => !sending && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Email {teamName}</DialogTitle>
          </DialogHeader>

          {copy.nobody ? (
            <p className="text-base text-foreground bg-muted border border-border rounded-md px-3 py-2">
              No one on this team can get email yet. Add people under Team
              members on this page first.
            </p>
          ) : (
            <p className="text-base text-muted-foreground">
              {copy.everyone}{" "}
              will get an email listing the open dates below, each with a
              button to sign up.
            </p>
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
              placeholder="e.g. We especially need help the last two weeks of the month."
            />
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
