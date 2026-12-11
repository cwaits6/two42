"use client";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { MemberGroup } from "@/lib/types";

interface DeleteTeamDialogProps {
  team: MemberGroup | null;
  memberCount: number;
  /** The team gives its members permissions, which deleting it ends. */
  givesPermissions?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

function membersText(n: number): string {
  if (n === 0) return "No one is on this team yet.";
  return `${n} member${n === 1 ? "" : "s"} will be taken off this team.`;
}

export function DeleteTeamDialog({
  team,
  memberCount,
  givesPermissions = false,
  onCancel,
  onConfirm,
}: DeleteTeamDialogProps) {
  return (
    <ConfirmDialog
      open={team !== null}
      onOpenChange={(open) => !open && onCancel()}
      title={team === null ? "" : `Delete ${team.name}?`}
      description={
        givesPermissions
          ? `${membersText(memberCount)} Its members will no longer get the permissions it gives.`
          : membersText(memberCount)
      }
      confirmLabel="Delete team"
      pendingLabel="Deleting…"
      onConfirm={onConfirm}
    />
  );
}
