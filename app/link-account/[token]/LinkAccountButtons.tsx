"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/errorCopy";
import {
  LINK_INVALID_TEXT,
  LINK_TRIES_TEXT,
  type LinkAnswer,
  type LinkMemberResponse,
} from "@/lib/members/linkAccount";

// The statuses the route answers with a meaning of its own.
const KNOWN_FAILURES = { 404: LINK_INVALID_TEXT, 429: LINK_TRIES_TEXT };

interface LinkAccountButtonsProps {
  token: string;
  memberName: string;
  /** The household the page said they would join, sent back so they never join another. */
  householdId: string | null;
}

export function LinkAccountButtons({ token, memberName, householdId }: LinkAccountButtonsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<LinkAnswer | null>(null);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(action: LinkAnswer) {
    setBusy(action);
    setError(null);
    const attempt = action === "confirm" ? "link this member" : "save your answer";
    let response: Response;
    let body: LinkMemberResponse;
    try {
      response = await fetch("/api/account/link-member", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action, householdId }),
      });
      body = (await response.json()) as LinkMemberResponse;
    } catch {
      setBusy(null);
      setError(failureMessage(attempt, "network"));
      return;
    }
    if (!response.ok) {
      setBusy(null);
      setError(failureMessage(attempt, response.status, KNOWN_FAILURES));
      return;
    }
    if (body.declined) {
      setDeclined(true);
      return;
    }
    // Left busy until the page changes: the link is used, and a second press
    // would be told it is no longer valid.
    toast.success(`${memberName} is linked to your account.`);
    router.replace(body.redirect ?? "/dashboard");
    router.refresh();
  }

  if (declined) {
    return (
      <div className="space-y-4" role="status">
        <p className="text-lg text-foreground">Not linked. Nothing changed on your account.</p>
        <Button
          size="lg"
          variant="outline"
          className="w-full font-semibold"
          nativeButton={false}
          render={<Link href="/dashboard" />}
        >
          Go to Home
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="text-base text-destructive">
          {error}
        </p>
      ) : null}
      <Button size="lg" className="w-full font-semibold" onClick={() => answer("confirm")} disabled={busy !== null}>
        {busy === "confirm" ? "Linking…" : "Link to my account"}
      </Button>
      <Button
        size="lg"
        variant="outline"
        className="w-full font-semibold"
        onClick={() => answer("decline")}
        disabled={busy !== null}
      >
        {busy === "decline" ? "Saving…" : "Don't link"}
      </Button>
    </div>
  );
}
