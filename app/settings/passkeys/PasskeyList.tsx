"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { PasskeyDialog } from "@/components/passkeys/PasskeyDialog";
import { usePasskeysOn } from "@/components/passkeys/usePasskeysOn";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  addPasskey,
  deletePasskeys,
  PASSKEY_COPY as COPY,
  readPasskeyState,
  type Passkey,
  type PasskeyState,
} from "@/lib/auth/passkeys";
import { createClient } from "@/lib/supabase/client";

const day = new Intl.DateTimeFormat("en-US", { dateStyle: "long" });
const on = (at: string) => day.format(new Date(at));

/** The person's passkeys, to add to and delete from. A browser that can't use a passkey still lists and deletes them. */
export function PasskeyList() {
  const client = useMemo(() => createClient(), []);
  const passkeys = usePasskeysOn();
  const [state, setState] = useState<PasskeyState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [warned, setWarned] = useState(false);
  const [deleting, setDeleting] = useState<Passkey | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const read = await readPasskeyState(client);
    setState(read);
    setFailed(read === null);
  }, [client]);

  const isOn = passkeys?.on;
  useEffect(() => {
    if (isOn === undefined) return;
    if (isOn) {
      void load();
    } else window.location.replace("/settings");
  }, [isOn, load]);

  async function add() {
    setWarned(false);
    setAddError(null);
    setBusy(true);
    const added = await addPasskey(client);
    if (added.ok) {
      toast.success(COPY.added);
      await load();
    } else if (added.why === "refused") {
      setAddError(added.message);
      // The list may have changed elsewhere, or the new one may be on it after all.
      await load();
    }
    setBusy(false);
  }

  /** Asks the server again first: a passkey may have been deleted on the phone since this page was read. */
  async function askToAdd() {
    setAddError(null);
    setBusy(true);
    const now = await readPasskeyState(client);
    if (now && !now.deletedOpensBackup) return add();
    setBusy(false);
    if (now) setWarned(true);
    else setAddError(COPY.notAdded);
  }

  async function remove(passkey: Passkey) {
    setDeleteError(null);
    setBusy(true);
    const gone = await deletePasskeys(client, [passkey.id]);
    if (gone) {
      setDeleting(null);
      toast.success(COPY.deletedDone);
      await load();
    } else setDeleteError(COPY.notDeleted);
    setBusy(false);
  }

  if (failed) {
    return (
      <Card>
        <CardContent className="space-y-4 pt-6">
          <p role="alert" className="text-lg text-foreground">
            Couldn&apos;t load your passkeys.
          </p>
          <Button variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (!state || !passkeys?.on) {
    return (
      <Card>
        <CardContent className="pt-6">
          <p role="status" className="sr-only">
            Loading your passkeys
          </p>
          <div className="h-16 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="space-y-5 pt-6">
        {state.passkeys.length === 0 ? (
          <p className="text-lg text-muted-foreground">{COPY.empty}</p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Your passkeys">
            {state.passkeys.map((passkey) => (
              <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0">
                <div className="min-w-0">
                  <p className="text-lg font-semibold break-words text-foreground">{passkey.name ?? COPY.unnamed}</p>
                  <p className="text-base text-muted-foreground">Added {on(passkey.createdAt)}</p>
                  {passkey.lastUsedAt && (
                    <p className="text-base text-muted-foreground">Last used {on(passkey.lastUsedAt)}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={`Delete ${passkey.name ?? COPY.unnamed}, added ${on(passkey.createdAt)}`}
                  onClick={() => {
                    setDeleteError(null);
                    setDeleting(passkey);
                  }}
                >
                  {COPY.delete}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {addError && (
          <p role="alert" className="text-base text-destructive">
            {addError}
          </p>
        )}
        {passkeys.can && (
          <Button disabled={busy} onClick={() => void askToAdd()}>
            <KeyRound className="mr-2 h-5 w-5" aria-hidden="true" />
            {COPY.add}
          </Button>
        )}
      </CardContent>

      <PasskeyDialog
        open={warned}
        title={COPY.warnTitle}
        body={COPY.warnBody}
        confirm={COPY.add}
        cancel={COPY.cancel}
        busy={busy}
        onConfirm={() => void add()}
        onCancel={() => setWarned(false)}
      />
      <PasskeyDialog
        open={deleting !== null}
        title={COPY.deleteTitle}
        body={COPY.deleteBody}
        notice={deleting?.opensBackup ? COPY.opensBackup : null}
        error={deleteError}
        confirm={COPY.deleteConfirm}
        cancel={COPY.cancel}
        destructive
        busy={busy}
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  );
}
