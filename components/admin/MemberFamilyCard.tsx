"use client";

import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useFamilyAnswers } from "@/components/admin/useFamilyAnswers";
import { AddFamilyDialog } from "@/components/family/AddFamilyDialog";
import { FamilyRowItem, useFamilyRows } from "@/components/family/FamilyList";
import { ErrorState } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  ADD_FAMILY,
  adminRelationships,
  answerName,
  CANCEL_REQUEST,
  FAMILY_ADMIN_HELP,
  FAMILY_EMPTY,
  FAMILY_HEADING,
  familyLabel,
  gotLineFor,
  orderFamily,
  REMOVE_LINK_TITLE,
  removeLinkBody,
  SAVE_FAILED,
  waitingLine,
  type FamilyCandidate,
  type FamilyRow,
  type FamilySide,
} from "@/lib/family/links";
import {
  addFamilyFor,
  cancelFamily,
  readPersonFamily,
  removeFamily,
  searchFamilyFor,
  type FamilyWrite,
} from "@/lib/family/reads";
import { logError } from "@/lib/log";
import { displayName, type NameParts } from "@/lib/names";

/**
 * A member's family for a church admin, each action saving at once. For a
 * member without an account the church admin also adds, answers and cancels,
 * which `canAct` allows.
 */
export function MemberFamilyCard({ member, canAct }: { member: NameParts & { id: string }; canAct: boolean }) {
  const read = useCallback(() => readPersonFamily(member.id), [member.id]);
  const search = useCallback((query: string) => searchFamilyFor(member.id, query), [member.id]);
  const { rows, failed, reload } = useFamilyRows(read);
  const answers = useFamilyAnswers(() => void reload());
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<FamilyRow | null>(null);
  const busy = saving || answers.busyId !== null;

  async function act(step: string, write: () => Promise<FamilyWrite>): Promise<boolean> {
    setSaving(true);
    const result = await write();
    if (!result.ok) {
      logError("Failed to save a member's family link", result.error, { route: "/admin/members/[id]", step });
      toast.error(SAVE_FAILED);
    }
    await reload();
    setSaving(false);
    return result.ok;
  }

  async function add(person: FamilyCandidate, side: FamilySide): Promise<string | null> {
    const result = await addFamilyFor(member.id, person.id, side);
    if (!result.ok) logError("Failed to add a member's family link", result.error, { route: "/admin/members/[id]" });
    await reload();
    return result.ok ? null : SAVE_FAILED;
  }

  const { got, links, sent } = orderFamily(rows ?? []);

  return (
    <Card className="mt-8">
      <CardContent className="space-y-4">
        <div>
          <h2 className="mb-1 text-2xl">{FAMILY_HEADING}</h2>
          {canAct && <p className="max-w-prose text-base text-muted-foreground">{FAMILY_ADMIN_HELP}</p>}
        </div>

        {failed ? (
          <ErrorState thing="the family links" onRetry={reload} />
        ) : (
          rows &&
          (rows.length === 0 ? (
            <p className="text-base">{FAMILY_EMPTY}</p>
          ) : (
            <ul aria-label={FAMILY_HEADING} className="divide-y divide-border">
              {got.map((row) => {
                const request = { id: row.id, asker: row, asked: member };
                return (
                  <FamilyRowItem key={row.id} row={row} title={gotLineFor(row, member)}>
                    <Button
                      disabled={busy}
                      aria-label={answerName("Accept", row)}
                      onClick={() => void answers.accept(request)}
                    >
                      Accept
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      aria-label={answerName("Decline", row)}
                      onClick={() => answers.decline(request)}
                    >
                      Decline
                    </Button>
                  </FamilyRowItem>
                );
              })}
              {links.map((row) => (
                <FamilyRowItem key={row.id} row={row} lines={[familyLabel(row)]}>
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

        {canAct && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            {ADD_FAMILY}
          </Button>
        )}
      </CardContent>

      <AddFamilyDialog
        open={adding}
        onOpenChange={setAdding}
        relationships={adminRelationships(member)}
        search={search}
        submitLabel={ADD_FAMILY}
        pendingLabel="Adding…"
        onSubmit={add}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={REMOVE_LINK_TITLE}
        description={removing && removeLinkBody(member, removing)}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removing && (await act("remove", () => removeFamily(removing.id)))) setRemoving(null);
        }}
      />
      {answers.dialog}
    </Card>
  );
}
