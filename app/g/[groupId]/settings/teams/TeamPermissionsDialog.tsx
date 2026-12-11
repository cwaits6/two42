"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { GroupPermission } from "@/lib/groups/permissions";
import { teamLabel } from "@/lib/groups/permissionSources";
import { createClient } from "@/lib/supabase/client";
import { PermissionTicks } from "../permissions/PermissionTicks";
import { saveTeamPermissions } from "./saveTeamPermissions";

interface TeamPermissionsDialogProps {
  groupId: string;
  team: { id: string; name: string };
  /** What the team gives its members now; undefined while unread, so nothing is saved against a guess. */
  permissions: GroupPermission[] | undefined;
  onClose: () => void;
  /** Called after a save, and after a failed one: a write may have landed before the one that failed. */
  onChanged: () => void;
}

export function TeamPermissionsDialog({ groupId, team, permissions, onClose, onChanged }: TeamPermissionsDialogProps) {
  const supabase = useMemo(() => createClient(), []);
  const [ticks, setTicks] = useState<Set<GroupPermission>>(() => new Set(permissions ?? []));
  const [saving, setSaving] = useState(false);
  const unread = permissions === undefined;

  async function save() {
    if (permissions === undefined) return;
    setSaving(true);
    const result = await saveTeamPermissions(supabase, { groupId, teamId: team.id, before: permissions, after: ticks });
    setSaving(false);
    onChanged();
    if (result === "failed") {
      toast.error("Couldn't save the permissions. Reload the page and try again.");
      return;
    }
    toast.success("Permissions saved.");
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl leading-tight">Permissions for {teamLabel(team.name)}</DialogTitle>
          <DialogDescription className="text-base">
            Everyone on this team gets these while they are on it. Only a leader changes who is on a team that gives
            permissions.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-4 flex-1 space-y-6 overflow-y-auto px-4 py-1">
          {unread && (
            <p role="alert" className="text-base text-destructive">
              Couldn&apos;t load this team&apos;s permissions. Reload the page and try again.
            </p>
          )}
          <PermissionTicks ticks={ticks} onChange={setTicks} disabled={saving || unread} />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || unread}>
            {saving ? "Saving…" : "Save permissions"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
