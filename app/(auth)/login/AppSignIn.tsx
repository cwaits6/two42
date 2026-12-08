"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ExchangeResponse } from "@/app/api/auth/app-sign-in/exchange/response";
import { AuthShell } from "../_components/AuthShell";

type State = { kind: "working" } | { kind: "confirm"; email: string };

async function exchange(code: string, confirm: boolean): Promise<ExchangeResponse | null> {
  try {
    const response = await fetch("/api/auth/app-sign-in/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, confirm }),
      credentials: "same-origin",
      cache: "no-store",
    });
    return (await response.json()) as ExchangeResponse;
  } catch {
    return null;
  }
}

/** Leaves for the page or the sign-in page; answers the address to confirm when the exchange asks. */
function settle(result: ExchangeResponse | null): string | null {
  if (result && "confirm" in result) return result.confirm.email;
  window.location.replace(result && "next" in result ? result.next : result?.login ?? "/login");
  return null;
}

/**
 * Signs the in-app browser in with the code the phone app put after the `#`.
 * A fragment never reaches a server or a Referer, and it is cleared from the
 * address before anything else runs.
 */
export function AppSignIn({ opened }: { opened: boolean }) {
  const [state, setState] = useState<State>({ kind: "working" });
  const [busy, setBusy] = useState(false);
  const code = useRef<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    if (!opened || !fragment) {
      window.location.replace("/login");
      return;
    }
    code.current = fragment;
    void exchange(fragment, false).then((result) => {
      const email = settle(result);
      if (email) setState({ kind: "confirm", email });
    });
  }, [opened]);

  const confirm = async () => {
    if (!code.current || busy) return;
    setBusy(true);
    settle(await exchange(code.current, true));
  };

  if (state.kind === "working") {
    return (
      <AuthShell title="Signing you in">
        <p className="font-sans text-lg text-muted-foreground" role="status">
          Opening the page…
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Sign in from the app">
      <div className="space-y-6">
        <p className="font-sans text-lg text-foreground">
          Continue as <strong className="break-all font-semibold">{state.email}</strong>?
        </p>
        <Button type="button" className="h-12 w-full text-lg" disabled={busy} onClick={confirm}>
          {busy ? "Signing in…" : "Continue"}
        </Button>
        <p className="font-sans text-lg text-muted-foreground">
          Not you?{" "}
          <Link
            href="/login"
            replace
            className="inline-flex min-h-11 items-center font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
          >
            Sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
