"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { addPasskey, claimPasskeyOffer, PASSKEY_COPY as COPY, passkeysReady } from "@/lib/auth/passkeys";
import { createClient } from "@/lib/supabase/client";
import { AuthShell } from "../_components/AuthShell";
import { AuthFormLoading } from "../_components/AuthFormLoading";

/** The person's one offer of a passkey. Used up as it shows; goes straight on when it isn't theirs to see. */
export function AddPasskeyOffer({ next }: { next: string }) {
  const client = useMemo(() => createClient(), []);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  // A full page load, so the next page doesn't keep this one's leave to make a passkey.
  const goOn = useCallback(() => window.location.replace(next), [next]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      // Asked first, so a browser that can't make one doesn't use the offer up.
      if ((await passkeysReady()) && (await claimPasskeyOffer(client))) setShown(true);
      else goOn();
    })();
  }, [client, goOn]);

  async function add() {
    setBusy(true);
    setError(null);
    const added = await addPasskey(client);
    if (added.ok) return goOn();
    setBusy(false);
    if (added.why === "refused") setError(added.message);
  }

  if (!shown) {
    return (
      <AuthShell title="Signing you in">
        <AuthFormLoading thing="your account" />
      </AuthShell>
    );
  }
  return (
    <AuthShell title={COPY.offer} kicker={COPY.about}>
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-base text-destructive">
            {error}
          </p>
        )}
        <Button size="lg" className="w-full font-semibold" disabled={busy} onClick={add}>
          {COPY.add}
        </Button>
        <Button size="lg" variant="outline" className="w-full font-semibold" disabled={busy} onClick={goOn}>
          {COPY.notNow}
        </Button>
      </div>
    </AuthShell>
  );
}
