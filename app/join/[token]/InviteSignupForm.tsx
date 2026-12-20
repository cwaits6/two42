"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import {
  ASK_TO_JOIN_BUTTON,
  INVITE_INVALID_TEXT,
  JOIN_PENDING_TITLE,
  JOIN_TRIES_TEXT,
  joinPendingText,
  leaderPendingText,
  type JoinReply,
} from "@/lib/groups/invites";
import { AccountAgeNotice } from "@/app/(auth)/_components/AccountAgeNotice";
import { useFieldFocus } from "@/app/(auth)/_components/useFieldFocus";

interface InviteSignupFormProps {
  token: string;
  groupName: string;
  /** The link asks before letting people in: the form sends a request. */
  asksFirst?: boolean;
}

const LABEL = "font-sans text-lg font-semibold text-foreground";
const NAME_REQUIRED = "Enter your name.";
const MESSAGES: Record<number, string> = {
  400: "Enter your name and a valid email address.",
  404: INVITE_INVALID_TEXT,
  409: "We can't set up an account for that email address. If you already have an account, sign in and open this link again.",
  429: JOIN_TRIES_TEXT,
};
const SEND_FAILED = "Couldn't send the email. Try again in a few minutes.";

export function InviteSignupForm({ token, groupName, asksFirst = false }: InviteSignupFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [waitingForLeader, setWaitingForLeader] = useState(false);
  const [joining, setJoining] = useState<string | null>(groupName);
  const [resent, setResent] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const focusField = useFieldFocus();

  /** Posts the name and email. "waiting" is a `pending` reply and "held" one with `emailSent: false`; see JoinReply. */
  async function send(): Promise<"sent" | "held" | "waiting" | false> {
    setError(null);
    setSending(true);
    try {
      const res = await fetch(`/api/join/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim() }),
      });
      if (res.ok) {
        const data: JoinReply | null = await res.json().catch(() => null);
        if (data && "pending" in data && data.pending) {
          setWaitingForLeader(data.awaiting === "leader");
          return "waiting";
        }
        if (data && "groupName" in data && data.groupName !== undefined) setJoining(data.groupName);
        return data && "emailSent" in data && !data.emailSent ? "held" : "sent";
      }
      setError(MESSAGES[res.status] ?? SEND_FAILED);
    } catch {
      setError(SEND_FAILED);
    } finally {
      setSending(false);
    }
    return false;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) {
      setNameError(NAME_REQUIRED);
      focusField("invite-name");
      return;
    }
    const result = await send();
    if (!result) return;
    setWaiting(result === "waiting");
    setHeld(result === "held");
    setSentTo(email.trim());
  }

  async function sendAgain() {
    setResent(false);
    const result = await send();
    if (!result) return;
    setWaiting(result === "waiting");
    setHeld(result === "held");
    setResent(result === "sent");
  }

  if (sentTo && waiting) {
    return (
      <div className="space-y-3" role="status">
        <p className="text-xl font-semibold text-foreground">{JOIN_PENDING_TITLE}</p>
        <p className="text-lg text-muted-foreground">
          {waitingForLeader ? leaderPendingText(groupName, sentTo) : joinPendingText(groupName, sentTo)}
        </p>
      </div>
    );
  }

  if (sentTo && held) {
    return (
      <div className="space-y-3" role="status">
        <p className="text-xl font-semibold text-foreground">We couldn&apos;t send your email</p>
        <p className="text-lg text-muted-foreground">
          You&apos;re added, but we couldn&apos;t send a link to{" "}
          <span className="font-medium text-foreground">{sentTo}</span> right now. Open this invite
          link again later and choose Continue to get it. If the link no longer works, ask a leader
          of the group for a new one.
        </p>
      </div>
    );
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <div className="space-y-3" role="status">
          <p className="text-xl font-semibold text-foreground">Check your email</p>
          <p className="text-lg text-muted-foreground">
            We sent a link to <span className="font-medium text-foreground">{sentTo}</span> to set
            up your account.{joining ? ` Open it to finish joining ${joining}.` : null}
          </p>
          <p className="text-base text-muted-foreground">
            Didn&apos;t get it? Check your spam folder, or send it again.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-base text-destructive">
            {error}
          </p>
        ) : null}
        <Button
          variant="outline"
          size="lg"
          className="w-full font-semibold"
          onClick={sendAgain}
          disabled={sending}
        >
          {sending ? "Sending…" : "Send again"}
        </Button>
        {resent && (
          <p role="status" className="text-base text-muted-foreground">
            Sent again.
          </p>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <RequiredLegend />
      <div className="space-y-1.5">
        <Label htmlFor="invite-name" className={LABEL} required>
          Name
        </Label>
        <Input
          id="invite-name"
          name="name"
          required
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameError(undefined);
          }}
          placeholder="Your name"
          className="h-12 text-lg"
          {...invalidFieldProps("invite-name", nameError)}
        />
        <FieldError fieldId="invite-name" message={nameError} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="invite-email" className={LABEL} required>
          Email
        </Label>
        <Input
          id="invite-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="your@email.com"
          className="h-12 text-lg"
        />
      </div>
      {error ? (
        <p role="alert" className="text-base text-destructive">
          {error}
        </p>
      ) : null}
      <AccountAgeNotice />
      <Button type="submit" size="lg" className="w-full font-semibold" disabled={sending}>
        {sending ? "Sending…" : asksFirst ? ASK_TO_JOIN_BUTTON : "Continue"}
      </Button>
    </form>
  );
}
