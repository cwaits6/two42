import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";
import { PERMISSION_COPY } from "@/shared/permissions";
import { matchingRoles, ROLE_SHORTCUTS, toggleRole } from "@/shared/roleShortcuts";
import { useColors } from "@/theme/useColors";
import { CheckRow } from "@/ui/CheckRow";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { tickedLine } from "./permissionsList";

function toggled(held: ReadonlySet<GroupPermission>, permission: GroupPermission): Set<GroupPermission> {
  const next = new Set(held);
  if (!next.delete(permission)) next.add(permission);
  return next;
}

/** The role shortcuts and every permission as a checkbox, for a person or a team. */
export function PermissionChoices({
  ticks,
  onChange,
  disabled,
}: {
  ticks: ReadonlySet<GroupPermission>;
  /** Takes the change, not its result, so two quick taps both count. */
  onChange: (change: (held: Set<GroupPermission>) => Set<GroupPermission>) => void;
  disabled: boolean;
}) {
  const colors = useColors();
  const matched = matchingRoles(ticks);
  return (
    <>
      <RowGroup title="Start from a role">
        {ROLE_SHORTCUTS.map((role) => {
          const on = matched.includes(role.name);
          return (
            <Row
              key={role.name}
              label={role.name}
              selected={on}
              disabled={disabled}
              onPress={() => onChange((held) => toggleRole(held, role.name))}
              trailing={on ? <Icon name="check" size={18} tintColor={colors.clayText} /> : <></>}
              testID={`role-${role.name}`}
            />
          );
        })}
      </RowGroup>
      <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite" testID="permissions-ticked">
        {tickedLine(ticks)}
      </Text>
      <RowGroup title="Permissions">
        {GROUP_PERMISSIONS.map((permission) => {
          const { label, description } = PERMISSION_COPY[permission];
          return (
            <CheckRow
              key={permission}
              label={label}
              detail={description}
              accessibilityLabel={label}
              accessibilityHint={description}
              checked={ticks.has(permission)}
              disabled={disabled}
              onToggle={() => onChange((held) => toggled(held, permission))}
              testID={`permission-${permission}`}
            />
          );
        })}
      </RowGroup>
    </>
  );
}
