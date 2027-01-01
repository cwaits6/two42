"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AddFamilyDialog } from "@/components/family/AddFamilyDialog";
import { FamilyRowItem, useFamilyRows } from "@/components/family/FamilyList";
import { ErrorState } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  ADD_FAMILY,
  askErrorMessage,
  CANCEL_REQUEST,
  DECLINE_OWN_BODY,
  declineTitle,
  FAMILY_EMPTY,
  FAMILY_HEADING,
  FAMILY_HELP,
  familyLabel,
  gotLine,
  hiddenLine,
  orderFamily,
  RELATIONSHIPS,
  removeBody,
  removeTitle,
  SAVE_FAILED,
  SEND_REQUEST,
  waitingLine,
  type FamilyCandidate,
  type FamilyRow,
  type FamilySide,
} from "@/lib/family/links";
import {
  acceptFamily,
  askFamily,
  cancelFamily,
  declineFamily,
  readMyFamily,
  removeFamily,
  searchFamily,
  suggestFamily,
  type FamilyWrite,
} from "@/lib/family/reads";
import { logError } from "@/lib/log";
import { displayName } from "@/lib/names";

/**
 * The member's own parents and children in other households, and the requests
 * between them. `hidden` is the saved choice to hide from the directory, which
 * the rows say.
 */
export function FamilyCard({ hidden }: { hidden: boolean }) {
  const { rows, failed, reload } = useFamilyRows(readMyFamily, hidden);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [declining, setDeclining] = useState<FamilyRow | null>(null);
  const [removing, setRemoving] = useState<FamilyRow | null>(null);

  /** Saves and reads the list again. Success shows only in the list. False keeps a dialog open to retry. */
  async function act(step: string, write: () => Promise<FamilyWrite>): Promise<boolean> {
    setBusy(true);
    const result = await write();
    if (!result.ok) {
      if (result.error) logError("Failed to save a family link", result.error, { route: "/profile", step });
      toast.error(SAVE_FAILED);
    }
    await reload();
    setBusy(false);
    return result.ok;
  }

  async function ask(person: FamilyCandidate, side: FamilySide): Promise<string | null> {
    const result = await askFamily(person.id, side);
    if (!result.ok) logError("Failed to send a family request", result.error, { route: "/profile" });
    await reload();
    return result.ok ? null : askErrorMessage(result.error?.code, person);
  }

  const { got, links, sent } = orderFamily(rows ?? []);

  return (
    <Card id="family" className="scroll-mt-24">
      <CardContent className="space-y-4">
        <div>
          <h2 className="mb-1 text-2xl">{FAMILY_HEADING}</h2>
          <p className="max-w-prose text-base text-muted-foreground">{FAMILY_HELP}</p>
        </div>

        {failed ? (
          <ErrorState thing="the family links" onRetry={reload} />
        ) : (
          rows &&
          (rows.length === 0 ? (
            <p className="text-base">{FAMILY_EMPTY}</p>
          ) : (
            <ul aria-label={FAMILY_HEADING} className="divide-y divide-border">
              {got.map((row) => (
                <FamilyRowItem key={row.id} row={row} title={gotLine(row)}>
                  <Button
                    disabled={busy}
                    aria-label={`Accept ${displayName(row)}'s request`}
                    onClick={() => void act("accept", () => acceptFamily(row.id))}
                  >
                    Accept
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-label={`Decline ${displayName(row)}'s request`}
                    onClick={() => setDeclining(row)}
                  >
                    Decline
                  </Button>
                </FamilyRowItem>
              ))}
              {links.map((row) => (
                <FamilyRowItem key={row.id} row={row} lines={[familyLabel(row), hiddenLine(row)]}>
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-label={`Remove ${displayName(row)}`}
                    onClick={() => setRemoving(row)}
                  >
                    Remove
                  </Button>
                </FamilyRowItem>
              ))}
              {sent.map((row) => (
                <FamilyRowItem key={row.id} row={row} lines={[waitingLine(row)]}>
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-label={`${CANCEL_REQUEST} to ${displayName(row)}`}
                    onClick={() => void act("cancel", () => cancelFamily(row.id))}
                  >
                    {CANCEL_REQUEST}
                  </Button>
                </FamilyRowItem>
              ))}
            </ul>
          ))
        )}

        <Button variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {ADD_FAMILY}
        </Button>
      </CardContent>

      <AddFamilyDialog
        open={adding}
        onOpenChange={setAdding}
        relationships={RELATIONSHIPS}
        search={searchFamily}
        suggest={suggestFamily}
        submitLabel={SEND_REQUEST}
        pendingLabel="Sending…"
        onSubmit={ask}
      />
      <ConfirmDialog
        open={declining !== null}
        onOpenChange={(open) => !open && setDeclining(null)}
        title={declining ? declineTitle(declining) : ""}
        description={DECLINE_OWN_BODY}
        confirmLabel="Decline"
        onConfirm={async () => {
          if (!declining) return;
          const saved = await act("decline", async () => {
            const result = await declineFamily(declining.id);
            // Nothing left to decline is as good as declined.
            return !result.ok && result.gone ? { ok: true } : result;
          });
          if (saved) setDeclining(null);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? removeTitle(removing) : ""}
        description={removing && removeBody(removing)}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removing && (await act("remove", () => removeFamily(removing.id)))) setRemoving(null);
        }}
      />
    </Card>
  );
}
