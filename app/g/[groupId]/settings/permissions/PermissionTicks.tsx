"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { PERMISSION_COPY, GROUP_PERMISSIONS, type GroupPermission } from "@/lib/groups/permissions";
import { permissionSummary, matchingRoles, ROLE_SHORTCUTS, toggleRole } from "@/lib/groups/roleShortcuts";

interface PermissionTicksProps {
  ticks: ReadonlySet<GroupPermission>;
  onChange: (next: Set<GroupPermission>) => void;
  disabled?: boolean;
}

/** The role shortcuts and the permission ticks, for a person or for a team. */
export function PermissionTicks({ ticks, onChange, disabled = false }: PermissionTicksProps) {
  const matched = matchingRoles(ticks);

  function toggle(permission: GroupPermission, on: boolean) {
    const next = new Set(ticks);
    if (on) next.add(permission);
    else next.delete(permission);
    onChange(next);
  }

  return (
    <>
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
              disabled={disabled}
              onClick={() => onChange(toggleRole(ticks, role.name))}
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
                  disabled={disabled}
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
    </>
  );
}
