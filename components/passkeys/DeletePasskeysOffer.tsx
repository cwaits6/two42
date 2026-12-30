"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { deletePasskeys, PASSKEY_COPY as COPY, passkeysOn, readPasskeyStateSoon, type Passkey } from "@/lib/auth/passkeys";
import { createClient } from "@/lib/supabase/client";
import { PasskeyDialog } from "./PasskeyDialog";

/**
 * After a password change or reset: offers to delete the passkeys on the
 * account, since someone who got in could have added one. Asks nothing, and
 * runs `onDone` at once, when there are none, they are switched off or they
 * can't be read.
 */
export function DeletePasskeysOffer({ onDone }: { onDone: () => void }) {
  const client = useMemo(() => createClient(), []);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onDone);
  const started = useRef(false);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void Promise.all([passkeysOn(), readPasskeyStateSoon(client)]).then(([on, state]) => {
      if (on && state && state.passkeys.length > 0) setPasskeys(state.passkeys);
      else done.current();
    });
  }, [client]);

  async function deleteAll(all: Passkey[]) {
    setBusy(true);
    setError(null);
    const gone = await deletePasskeys(client, all.map((p) => p.id));
    setBusy(false);
    if (gone) done.current();
    else setError(COPY.notDeletedAll);
  }

  if (!passkeys) return null;
  return (
    <PasskeyDialog
      open
      title={COPY.deleteAllTitle}
      body={COPY.deleteAllBody}
      notice={passkeys.some((p) => p.opensBackup) ? COPY.opensBackup : null}
      error={error}
      confirm={COPY.deleteAllConfirm}
      cancel={COPY.keepAll}
      destructive
      busy={busy}
      onConfirm={() => void deleteAll(passkeys)}
      onCancel={() => done.current()}
    />
  );
}
