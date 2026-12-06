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
import {
  INVITE_DECLINED,
  INVITE_ELSEWHERE,
  INVITE_HAS_ACCOUNT,
  INVITE_IN_USE,
  INVITE_LIMIT,
  INVITE_NOT_SENT,
  INVITE_SETTING_UP,
  type MemberAccountResponse,
} from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { EMAIL } from "@/lib/emailAddress";
import { failureMessage } from "@/lib/errorCopy";

interface InviteToTwo42DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: string;
  member: { id: string; name: string; email: string };
  /** Called with the address the invite went to. */
  onSent: (email: string) => void;
}

const FIELD_ID = "invite-to-two42-email";
const INVALID_EMAIL = "Enter a valid email address.";

// The route's answers that are shown as sent. Anything else it says is
// replaced with fixed copy, so no other server text reaches the dialog.
const REFUSALS = new Set([
  INVALID_EMAIL,
  INVITE_HAS_ACCOUNT,
  INVITE_DECLINED,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_LIMIT,
  INVITE_ELSEWHERE,
  INVITE_SETTING_UP,
]);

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
      setError(INVALID_EMAIL);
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
      setError(failureMessage("send the invite", "network"));
      return;
    }
    setSending(false);
    if (!response.ok || !body.sent) {
      setError(
        body.error && REFUSALS.has(body.error) ? body.error : failureMessage("send the invite", response.status),
      );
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
