"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { failureMessage } from "@/lib/errorCopy";
import { PASSKEY_COPY as COPY, passkeysReady, readPasskeyStateSoon, signInWithPasskey } from "@/lib/auth/passkeys";
import { safeNext } from "@/lib/auth/safeNext";
import { usePasskeysOn } from "@/components/passkeys/usePasskeysOn";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AuthShell } from "../_components/AuthShell";
import { fieldValue } from "../_components/fieldValue";

export function LoginForm() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("redirect"));
  const passkeys = usePasskeysOn();
  const usable = passkeys !== null && passkeys.on && passkeys.can;

  /** Leaves with a full page load, so the next page doesn't keep this one's leave to use a passkey. */
  const leave = (to: string) => window.location.replace(to);

  const passkeySignIn = async () => {
    setLoading(true);
    setError(null);
    const result = await signInWithPasskey(supabase);
    if (result.ok) return leave(next);
    setLoading(false);
    // Cancelling leaves the page as it was.
    if (result.why !== "cancelled") setError(result.why === "deleted" ? COPY.deleted : COPY.failed);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const email = fieldValue(e.currentTarget, "email");
    const password = fieldValue(e.currentTarget, "password");

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      setLoading(false);
      setError(
        signInError.code === "invalid_credentials"
          ? "That email and password don't match. Try again, or reset your password."
          : failureMessage("sign you in", signInError.status),
      );
      return;
    }

    // A saved password can be sent before the first check answers.
    const ready = passkeys ? usable : await passkeysReady();
    const state = ready ? await readPasskeyStateSoon(supabase) : null;
    const offer = state !== null && state.offerDue && !state.deletedOpensBackup;
    leave(offer ? `/add-passkey?next=${encodeURIComponent(next)}` : next);
  };

  return (
    <AuthShell
      title="Sign in"
      altPrompt="No account yet?"
      altLabel="Use an invite link"
      altNote={
        <>
          <span className="block">
            Group invite: enter your name and email, and we’ll email you a link to set up your
            account.
          </span>
          <span className="mt-2 block">
            Household invite: ask for an account, and a church admin emails you that link once
            they approve it.
          </span>
        </>
      }
    >
      {/* The fields have no name: if the page's scripts never start, the browser
          submits the form itself, and a named field would land in the address. */}
      <form onSubmit={handleSubmit} className="space-y-5">
        <RequiredLegend />
        <div className="space-y-1.5">
          <Label
            htmlFor="email"
            className="font-sans text-lg font-semibold text-foreground"
            required
          >
            Email
          </Label>
          <Input
            id="email"
            type="email"
            required
            autoComplete="email"
            placeholder="your@email.com"
            className="h-12 text-lg"
          />
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="password"
            className="font-sans text-lg font-semibold text-foreground"
            required
          >
            Password
          </Label>
          <Input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            placeholder="Your password"
            className="h-12 text-lg"
          />
        </div>
        {error && (
          <p role="alert" className="text-base text-destructive">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="w-full font-semibold"
          disabled={loading}
        >
          {loading ? "Signing in…" : "Sign in"}
        </Button>
        {usable && (
          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full font-semibold"
              disabled={loading}
              onClick={passkeySignIn}
            >
              <KeyRound aria-hidden />
              {COPY.signIn}
            </Button>
            <p className="text-center text-base text-muted-foreground">{COPY.none}</p>
          </div>
        )}
        <p className="text-center">
          <Link
            href="/forgot-password"
            className="inline-flex min-h-11 items-center text-base font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
          >
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
