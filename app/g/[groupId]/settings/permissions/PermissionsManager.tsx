"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { PERMISSION_COPY, GROUP_PERMISSIONS, type GroupPermission } from "@/lib/groups/permissions";
import { permissionSummary, matchingRoles, ROLE_SHORTCUTS, toggleRole } from "@/lib/groups/roleShortcuts";
import { createClient } from "@/lib/supabase/client";
import { savePermissions } from "./savePermissions";

export type PermissionPerson = { id: string; name: string; permissions: GroupPermission[] };

interface PermissionsManagerProps {
  groupId: string;
  /** The group's members who aren't leaders, with their ticks. */
  people: PermissionPerson[];
}

export function PermissionsManager({ groupId, people }: PermissionsManagerProps) {
  const router = useRouter();
  // null: closed; "new": giving someone their first permissions; else the person being edited.
  const [open, setOpen] = useState<PermissionPerson | "new" | null>(null);

  const holders = people.filter((p) => p.permissions.length > 0);
  const candidates = people.filter((p) => p.permissions.length === 0);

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
                    <p className="text-base text-muted-foreground">{permissionSummary(person.permissions)}</p>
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

  function toggle(permission: GroupPermission, on: boolean) {
    setTicks((prev) => {
      const next = new Set(prev);
      if (on) next.add(permission);
      else next.delete(permission);
      return next;
    });
  }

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

  const matched = matchingRoles(ticks);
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
          <DialogDescription className="text-base">Choose what they can do in this group.</DialogDescription>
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

          <fieldset>
            <legend className="mb-2 text-base font-medium">Start from a role</legend>
            <div className="flex flex-wrap gap-2">
              {ROLE_SHORTCUTS.map((role) => (
                <Button
                  key={role.name}
                  size="sm"
                  className="text-base"
                  variant={matched.includes(role.name) ? "default" : "outline"}
                  aria-pressed={matched.includes(role.name)}
                  onClick={() => setTicks((prev) => toggleRole(prev, role.name))}
                >
                  {role.name}
                </Button>
              ))}
            </div>
            <p className="mt-3 text-base text-muted-foreground" aria-live="polite">
              {ticks.size === 0 ? "Nothing ticked yet." : `Ticked: ${permissionSummary(ticks)}`}
            </p>
          </fieldset>

          <fieldset>
            <legend className="mb-1 text-base font-medium">Permissions</legend>
            <div className="divide-y">
              {GROUP_PERMISSIONS.map((permission) => {
                const id = `permission-${permission}`;
                return (
                  <div key={permission} className="flex items-start gap-3 py-3">
                    <Checkbox
                      id={id}
                      checked={ticks.has(permission)}
                      onCheckedChange={(on) => toggle(permission, on === true)}
                      aria-describedby={`${id}-description`}
                      className="mt-0.5"
                    />
                    <div>
                      <Label htmlFor={id} className="text-base font-medium">
                        {PERMISSION_COPY[permission].label}
                      </Label>
                      <p id={`${id}-description`} className="text-base text-muted-foreground">
                        {PERMISSION_COPY[permission].description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </fieldset>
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
