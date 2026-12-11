import { Redirect, Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";
import type { PermissionPerson } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { PERMISSION_COPY } from "@/shared/permissions";
import { matchingRoles, ROLE_SHORTCUTS, toggleRole } from "@/shared/roleShortcuts";
import { useLoad } from "@/shared/useLoad";
import { colors, MIN_TARGET, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./ChoiceRows";
import { Notice, type NoticeMessage } from "./Notice";
import { permissionsSaved } from "./peopleChanges";
import { canSave, splitPeople, teamLines, tickedLine } from "./permissionsList";
import { opensSection } from "./sections";

export const PERMISSIONS_ROUTE = "/g/[groupId]/settings/permissions";

/** One permission as a checkbox, with what it lets a member do. */
function CheckRow({ permission, checked, disabled, onToggle }: { permission: GroupPermission; checked: boolean; disabled: boolean; onToggle: () => void }) {
  const { label, description } = PERMISSION_COPY[permission];
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={({ pressed }) => [styles.check, pressed && styles.pressed]}
      testID={`permission-${permission}`}
    >
      <AdaptiveRow style={styles.checkMain}>
        <SymbolView name={checked ? "checkmark.square.fill" : "square"} size={24} tintColor={checked ? colors.clayText : colors.muted} />
        <View style={styles.checkText}>
          <Text variant="bodyStrong">{label}</Text>
          <Text variant="caption" color={colors.muted}>
            {description}
          </Text>
        </View>
      </AdaptiveRow>
    </Pressable>
  );
}

/**
 * Give permissions, or one member's permissions to change. `editing` is null to choose a member
 * first, from those who hold none.
 */
export function PermissionsEditor({
  editing,
  candidates,
  holders,
  onSaved,
  onFailed,
  onCancel,
}: {
  editing: PermissionPerson | null;
  candidates: PermissionPerson[];
  holders: PermissionPerson[];
  onSaved: () => void;
  /** A write may have landed before the one that failed, so the list is read again. */
  onFailed: () => void;
  /** Shown beside the list on a wide window, where there is no back button. */
  onCancel?: () => void;
}) {
  const { viewer, group } = useGroup();
  const [personId, setPersonId] = useState<string | null>(null);
  // A partly saved new grant moves its member to the holders; they stay chosen for the retry.
  const moved = editing ? undefined : holders.find((p) => p.id === personId);
  const person = editing ?? candidates.find((p) => p.id === personId) ?? moved ?? null;
  const [ticks, setTicks] = useState<Set<GroupPermission>>(() => new Set(editing?.permissions ?? []));
  // What the leader started from, so a save applies only their own changes to the latest grants
  // and keeps one another leader made after the editor opened.
  const [opened] = useState<ReadonlySet<GroupPermission>>(() => new Set(editing?.permissions ?? []));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const busy = useRef(false);
  // Every permission a save has tried to change. A failed save may have landed some of its writes,
  // so a retry applies the ticks to these too, not only to what differs from the opened grants.
  const attempted = useRef<Set<GroupPermission>>(new Set());
  // After a failed save the grants on screen may be missing writes that landed, so Save waits for
  // a read that replaces them; saving against them could write nothing and report success.
  const [failedOn, setFailedOn] = useState<PermissionPerson | null>(null);
  const stale = failedOn !== null && failedOn === person;
  // The person on screen when a save fails, which a refresh during the save may have replaced.
  const latestPerson = useRef(person);
  useEffect(() => {
    latestPerson.current = person;
  });

  function toggle(permission: GroupPermission) {
    setTicks((held) => {
      const next = new Set(held);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });
  }

  async function save() {
    if (!person || busy.current || stale) return;
    busy.current = true;
    setSaving(true);
    setNotice(null);
    const after = new Set(person.permissions);
    for (const permission of GROUP_PERMISSIONS) {
      if (ticks.has(permission) === opened.has(permission) && !attempted.current.has(permission)) continue;
      attempted.current.add(permission);
      if (ticks.has(permission)) after.add(permission);
      else after.delete(permission);
    }
    const result = await backend
      .savePermissions(viewer, group.groupId, person.id, person.permissions, after)
      .catch(() => ({ ok: false as const, message: "Couldn't save the permissions. Reload the page and try again." }));
    busy.current = false;
    setSaving(false);
    if (result.ok) {
      onSaved();
      return;
    }
    setNotice({ ok: false, message: result.message });
    setFailedOn(latestPerson.current);
    onFailed();
  }

  const matched = matchingRoles(ticks);
  const fromTeams = person ? teamLines(person) : [];
  return (
    <View style={styles.editor}>
      <Text variant="title" accessibilityRole="header">
        {editing ? `Permissions for ${editing.name}` : "Give permissions"}
      </Text>
      <Text variant="callout" color={colors.muted}>
        Choose what they can do in this group.
      </Text>
      <Notice notice={notice} />
      {editing ? null : (
        <ChoiceRows
          title="Member"
          options={[...(moved ? [moved] : []), ...candidates.filter((p) => p !== moved)].map((p) => ({ value: p.id, label: p.name }))}
          value={personId ?? ""}
          onChange={setPersonId}
          disabled={saving}
          testID="permission-person"
        />
      )}
      <RowGroup title="Start from a role">
        {ROLE_SHORTCUTS.map((role) => {
          const on = matched.includes(role.name);
          return (
            <Row
              key={role.name}
              label={role.name}
              selected={on}
              disabled={saving}
              onPress={() => setTicks((held) => toggleRole(held, role.name))}
              trailing={on ? <SymbolView name="checkmark" size={18} tintColor={colors.clayText} /> : <></>}
              testID={`role-${role.name}`}
            />
          );
        })}
      </RowGroup>
      <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite" testID="permissions-ticked">
        {tickedLine(ticks)}
      </Text>
      <RowGroup title="Permissions">
        {GROUP_PERMISSIONS.map((permission) => (
          <CheckRow key={permission} permission={permission} checked={ticks.has(permission)} disabled={saving} onToggle={() => toggle(permission)} />
        ))}
      </RowGroup>
      {fromTeams.length > 0 ? (
        <View style={styles.fromTeams} testID="permissions-from-teams">
          <Text variant="heading" accessibilityRole="header">
            From teams
          </Text>
          {fromTeams.map((line) => (
            <Text key={line} variant="body">
              {line}
            </Text>
          ))}
          <Text variant="callout" color={colors.muted}>
            Only a leader changes who is on a team that gives permissions.
          </Text>
        </View>
      ) : null}
      <Button
        label={saving ? "Saving…" : "Save permissions"}
        disabled={saving || stale || !canSave(editing !== null, person !== null, ticks.size)}
        onPress={() => void save()}
        testID="permissions-save"
      />
      {stale ? <Button kind="secondary" label="Load the latest permissions" onPress={onFailed} testID="permissions-reload" /> : null}
      {onCancel ? <Button kind="secondary" label="Cancel" disabled={saving} onPress={onCancel} /> : null}
    </View>
  );
}

/** The editor on its own page, on a narrow window: a holder's by `id`, or Give permissions without one. */
export function PermissionEditorScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  // A save can finish after the leader has gone back and opened another page; going back then
  // would close that page instead.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const allowed = opensSection(group, "leader");
  const { state, reload, refresh } = useLoad(
    () => (allowed ? backend.groupPermissions(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, allowed],
    PERMISSIONS_ROUTE,
  );
  const [failedNew, setFailedNew] = useState(false);
  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const people = state.status === "ready" ? splitPeople(state.data) : null;
  const editing = id ? (people?.holders.find((p) => p.id === id) ?? null) : null;
  const title = id ? "Edit permissions" : "Give permissions";
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading permissions" /> : null}
        {state.status === "failed" ? <Failed what="permissions" reference={state.reference} onRetry={reload} /> : null}
        {people && id && !editing ? <Empty message="This member no longer has permissions to change." /> : null}
        {people && !id && people.candidates.length === 0 && !failedNew ? <Empty message="Everyone who can sign in already has permissions." /> : null}
        {people && (editing || (!id && (people.candidates.length > 0 || failedNew))) ? (
          <PermissionsEditor
            key={editing?.id ?? "new"}
            editing={editing}
            candidates={people.candidates}
            holders={people.holders}
            onSaved={() => {
              permissionsSaved.leave(group.groupId, "Permissions saved.");
              if (mounted.current) router.back();
            }}
            onFailed={() => {
              if (!id) setFailedNew(true);
              refresh();
            }}
          />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  editor: { gap: space.lg },
  fromTeams: { gap: space.sm },
  check: {
    minHeight: MIN_TARGET + 8,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
    justifyContent: "center",
  },
  checkMain: { ...adaptiveText, gap: space.md },
  checkText: { ...adaptiveText, gap: 2 },
  pressed: { backgroundColor: colors.panel },
});
