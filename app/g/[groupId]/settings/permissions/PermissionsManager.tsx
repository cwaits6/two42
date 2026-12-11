"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/states/EmptyState";
import { PERMISSION_COPY, type GroupPermission } from "@/lib/groups/permissions";
import { permissionSources, teamGivenPermissions, teamLabel, type PermissionTeam } from "@/lib/groups/permissionSources";
import { createClient } from "@/lib/supabase/client";
import { PermissionTicks } from "./PermissionTicks";
import { savePermissions } from "./savePermissions";

export type PermissionPerson = {
  id: string;
  name: string;
  /** Their own ticks. */
  permissions: GroupPermission[];
  /** The teams they are on that give permissions. */
  teams: PermissionTeam[];
};

interface PermissionsManagerProps {
  groupId: string;
  /** The group's members who aren't leaders, with their ticks and what their teams give them. */
  people: PermissionPerson[];
}

export function PermissionsManager({ groupId, people }: PermissionsManagerProps) {
  const router = useRouter();
  // null: closed; "new": giving someone their first permissions; else the person being edited.
  const [open, setOpen] = useState<PermissionPerson | "new" | null>(null);

  const lines = (p: PermissionPerson) => permissionSources(p.permissions, p.teams);
  const holders = people.filter((p) => lines(p).length > 0);
  const candidates = people.filter((p) => lines(p).length === 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-2xl font-bold text-brand-primary-text">People with permissions</h2>
        {candidates.length > 0 && (
          <Button onClick={() => setOpen("new")}>
            <Plus aria-hidden="true" />
            Give permissions
          </Button>
        )}
      </div>
      {holders.length === 0 ? (
        <EmptyState icon={KeyRound} message="No one has permissions yet." />
      ) : (
        <ul className="space-y-3">
          {holders.map((person) => (
            <li key={person.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center gap-4 pt-5 pb-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{person.name}</p>
                    <ul className="text-base text-muted-foreground">
                      {lines(person).map((line) => (
                        <li key={line.permission}>{line.text}</li>
                      ))}
                    </ul>
                  </div>
                  <Button variant="outline" onClick={() => setOpen(person)} aria-label={`Edit permissions for ${person.name}`}>
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {open && (
        <PermissionsDialog
          key={open === "new" ? "new" : open.id}
          groupId={groupId}
          person={open === "new" ? null : open}
          candidates={candidates}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            router.refresh();
          }}
          onFailed={() => router.refresh()}
        />
      )}
    </>
  );
}

function PermissionsDialog({
  groupId,
  person: editing,
  candidates,
  onClose,
  onSaved,
  onFailed,
}: {
  groupId: string;
  /** The person being edited, or null to pick a member first. */
  person: PermissionPerson | null;
  candidates: PermissionPerson[];
  onClose: () => void;
  onSaved: () => void;
  /** A write may have landed before the one that failed, so the list is read again. */
  onFailed: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [personId, setPersonId] = useState<string | null>(null);
  const person = editing ?? candidates.find((p) => p.id === personId) ?? null;
  const [ticks, setTicks] = useState<Set<GroupPermission>>(() => new Set(editing?.permissions ?? []));
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!person) return;
    setSaving(true);
    const result = await savePermissions(supabase, { groupId, personId: person.id, before: person.permissions, after: ticks });
    setSaving(false);
    if (result === "failed") {
      toast.error("Couldn't save the permissions. Reload the page and try again.");
      onFailed();
      return;
    }
    toast.success("Permissions saved.");
    onSaved();
  }

  const fromTeams = (person?.teams ?? []).filter((team) => team.permissions.length > 0);
  const items = candidates.map((p) => ({ value: p.id, label: p.name }));
  // A new person with nothing ticked would save nothing, so there is nothing to confirm yet.
  const canSave = !!person && (editing !== null || ticks.size > 0);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl leading-tight">
            {editing ? `Permissions for ${editing.name}` : "Give permissions"}
          </DialogTitle>
          <DialogDescription className="text-base">
            Choose what they can do in this group. A team can give its members permissions too.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-4 flex-1 space-y-6 overflow-y-auto px-4 py-1">
          {!editing && (
            <div className="space-y-2">
              <Label htmlFor="permission-person" className="text-base font-medium">
                Member
              </Label>
              <Select items={items} value={personId} onValueChange={(v) => setPersonId(v as string | null)}>
                <SelectTrigger id="permission-person" className="w-full">
                  <SelectValue placeholder="Choose a member" />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <PermissionTicks ticks={ticks} onChange={setTicks} disabled={saving} />

          {fromTeams.length > 0 && (
            <section aria-labelledby="permissions-from-teams">
              <h3 id="permissions-from-teams" className="mb-1 text-base font-medium">
                From teams
              </h3>
              <ul className="text-base text-muted-foreground">
                {[...fromTeams]
                  .sort((x, y) => x.name.localeCompare(y.name))
                  .map((team) => (
                    <li key={team.name}>
                      {teamLabel(team.name)}:{" "}
                      {teamGivenPermissions([team])
                        .map((permission) => PERMISSION_COPY[permission].name)
                        .join(", ")}
                    </li>
                  ))}
              </ul>
              <p className="mt-2 text-base text-muted-foreground">
                They have these while they are on the team. Only a leader changes who is on a team that gives
                permissions.
              </p>
            </section>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !canSave}>
            {saving ? "Saving…" : "Save permissions"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
