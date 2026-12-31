"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deletePasskeys, PASSKEY_COPY as COPY, passkeysOn, readPasskeyStateSoon, type Passkey } from "@/lib/auth/passkeys";
import { createClient } from "@/lib/supabase/client";
import { PasskeyDialog } from "./PasskeyDialog";

/**
 * After a password change or reset: offers to delete the passkeys on the
 * account, since someone who got in could have added one. Asks nothing, and
 * runs `onDone` at once, when there are none or they are switched off, and says
 * so when they can't be read.
 */
export function DeletePasskeysOffer({ onDone }: { onDone: () => void }) {
  const client = useMemo(() => createClient(), []);
  const [passkeys, setPasskeys] = useState<Passkey[] | "unread" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onDone);
  const started = useRef(false);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  const check = useCallback(async () => {
    const [on, state] = await Promise.all([passkeysOn(), readPasskeyStateSoon(client)]);
    if (on === false || state?.passkeys.length === 0) done.current();
    else setPasskeys(on && state ? state.passkeys : "unread");
  }, [client]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void check();
  }, [check]);

  async function checkAgain() {
    setBusy(true);
    await check();
    setBusy(false);
  }

  async function deleteAll(all: Passkey[]) {
    setBusy(true);
    setError(null);
    const gone = await deletePasskeys(client, all.map((p) => p.id));
    setBusy(false);
    if (gone) done.current();
    else setError(COPY.notDeletedAll);
  }

  if (!passkeys) return null;
  if (passkeys === "unread") {
    return (
      <PasskeyDialog
        open
        title={COPY.unreadTitle}
        body={COPY.unreadBody}
        confirm={COPY.tryAgain}
        cancel={COPY.notNow}
        busy={busy}
        onConfirm={() => void checkAgain()}
        onCancel={() => done.current()}
      />
    );
  }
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
