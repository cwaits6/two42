"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { LinkAnswer, LinkMemberResponse } from "@/lib/members/linkAccount";

interface LinkAccountButtonsProps {
  token: string;
  memberName: string;
}

export function LinkAccountButtons({ token, memberName }: LinkAccountButtonsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<LinkAnswer | null>(null);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(action: LinkAnswer) {
    setBusy(action);
    setError(null);
    let response: Response;
    let body: LinkMemberResponse;
    try {
      response = await fetch("/api/account/link-member", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action }),
      });
      body = (await response.json()) as LinkMemberResponse;
    } catch {
      setBusy(null);
      setError("Could not save your answer. Check your connection and try again.");
      return;
    }
    setBusy(null);
    if (!response.ok) {
      setError(body.error ?? "Could not save your answer.");
      return;
    }
    if (body.declined) {
      setDeclined(true);
      return;
    }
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
