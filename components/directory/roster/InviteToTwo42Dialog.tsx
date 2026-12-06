"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import type { MemberAccountResponse } from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { EMAIL } from "@/lib/emailAddress";

interface InviteToTwo42DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: string;
  member: { id: string; name: string; email: string };
  /** Called with the address the invite went to. */
  onSent: (email: string) => void;
}

const FIELD_ID = "invite-to-two42-email";

/** Sends a member without an account the email that sets up their account. */
export function InviteToTwo42Dialog({ open, onOpenChange, groupId, member, onSent }: InviteToTwo42DialogProps) {
  const [email, setEmail] = useState(member.email);
  const [error, setError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  // Set by a refusal of the address itself. The field is disabled while
  // sending, so focus moves once it is enabled again.
  const [refocus, setRefocus] = useState(false);

  useEffect(() => {
    if (!refocus || sending) return;
    document.getElementById(FIELD_ID)?.focus();
    setRefocus(false);
  }, [refocus, sending]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address || !EMAIL.test(address)) {
      setError("Enter a valid email address.");
      document.getElementById(FIELD_ID)?.focus();
      return;
    }
    setSending(true);
    let response: Response;
    let body: MemberAccountResponse;
    try {
      response = await fetch(`/api/groups/${groupId}/members/${member.id}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      body = (await response.json()) as MemberAccountResponse;
    } catch {
      setSending(false);
      setError("Could not send the invite. Check your connection and try again.");
      return;
    }
    setSending(false);
    if (!response.ok || !body.sent) {
      setError(body.error ?? "Could not send the invite.");
      if (body.field === "email") setRefocus(true);
      return;
    }
    onSent(address);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !sending) && onOpenChange(next)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Invite to two42</DialogTitle>
            <DialogDescription className="text-base">
              {member.name} gets an email with a link to set up their account. Their groups, teams and
              serving dates stay with them.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-4">
            <RequiredLegend />
            <Label htmlFor={FIELD_ID} required>
              Email
            </Label>
            <Input
              id={FIELD_ID}
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(undefined);
              }}
              autoComplete="off"
              maxLength={254}
              required
              disabled={sending}
              {...invalidFieldProps(FIELD_ID, error)}
            />
            <FieldError fieldId={FIELD_ID} message={error} />
            <p className="text-base text-muted-foreground">
              If they already have a two42 account, use Link to account instead.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
              Cancel
            </Button>
            <Button type="submit" disabled={sending}>
              {sending ? "Sending…" : "Send invite"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
