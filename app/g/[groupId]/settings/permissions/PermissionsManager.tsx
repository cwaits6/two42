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
  const [editing, setEditing] = useState<PermissionPerson | null>(null);
  const [choosing, setChoosing] = useState(false);

  const holders = people.filter((p) => p.permissions.length > 0);
  const candidates = people.filter((p) => p.permissions.length === 0);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <p className="text-base text-muted-foreground">Leaders have every permission.</p>
        {candidates.length > 0 && (
          <Button size="lg" onClick={() => setChoosing(true)}>
            <Plus className="mr-2 h-5 w-5" />
            Give permissions
          </Button>
        )}
      </div>

      <h2 className="mb-4 text-2xl font-bold text-brand-primary-text">People with permissions</h2>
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
                  <Button variant="outline" onClick={() => setEditing(person)} aria-label={`Edit permissions for ${person.name}`}>
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {choosing && (
        <ChoosePersonDialog
          candidates={candidates}
          onCancel={() => setChoosing(false)}
          onChoose={(person) => {
            setChoosing(false);
            setEditing(person);
          }}
        />
      )}
      {editing && (
        <PermissionsDialog
          key={editing.id}
          groupId={groupId}
          person={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
          onFailed={() => router.refresh()}
        />
      )}
    </>
  );
}

function ChoosePersonDialog({
  candidates,
  onCancel,
  onChoose,
}: {
  candidates: PermissionPerson[];
  onCancel: () => void;
  onChoose: (person: PermissionPerson) => void;
}) {
  const [personId, setPersonId] = useState<string | null>(null);
  const items = candidates.map((p) => ({ value: p.id, label: p.name }));
  const chosen = candidates.find((p) => p.id === personId) ?? null;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Give permissions</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="permission-person" className="text-base">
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
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!chosen} onClick={() => chosen && onChoose(chosen)}>
            Next
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PermissionsDialog({
  groupId,
  person,
  onClose,
  onSaved,
  onFailed,
}: {
  groupId: string;
  person: PermissionPerson;
  onClose: () => void;
  onSaved: () => void;
  /** A write may have landed before the one that failed, so the list is read again. */
  onFailed: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [ticks, setTicks] = useState<Set<GroupPermission>>(() => new Set(person.permissions));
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

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Permissions</DialogTitle>
          <DialogDescription className="text-base">{person.name}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-2">
          <fieldset>
            <legend className="mb-2 text-base font-medium">Start from a role</legend>
            <div className="flex flex-wrap gap-2">
              {ROLE_SHORTCUTS.map((role) => (
                <Button
                  key={role.name}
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

          <fieldset className="space-y-1">
            <legend className="mb-2 text-base font-medium">Permissions</legend>
            {GROUP_PERMISSIONS.map((permission) => {
              const id = `permission-${permission}`;
              return (
                <div key={permission} className="flex items-start gap-3 py-2">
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
          </fieldset>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save permissions"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
