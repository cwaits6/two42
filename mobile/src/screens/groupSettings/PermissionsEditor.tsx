import { Redirect, Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { PermissionPerson } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./ChoiceRows";
import { Notice } from "./Notice";
import { permissionsSaved } from "./peopleChanges";
import { PermissionChoices } from "./PermissionChoices";
import { canSave, splitPeople, teamLines } from "./permissionsList";
import { opensSection } from "./sections";
import { usePermissionDraft } from "./usePermissionDraft";

export const PERMISSIONS_ROUTE = "/g/[groupId]/settings/permissions";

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
  const { ticks, setTicks, saving, stale, notice, save } = usePermissionDraft({
    opened: editing?.permissions ?? [],
    held: person?.permissions ?? [],
    source: person,
    write: (before, after) => backend.savePermissions(viewer, group.groupId, person?.id ?? "", before, after),
    onSaved,
    onFailed,
  });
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
      <PermissionChoices ticks={ticks} onChange={setTicks} disabled={saving} />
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

/**
 * The editor with its own read each time it opens, so it never starts from permissions the list
 * kept: a holder's by `id`, or Give permissions without one.
 */
export function FreshPermissionsEditor({
  id,
  onSaved,
  onFailed,
  onCancel,
}: {
  id: string | null;
  onSaved: () => void;
  onFailed?: () => void;
  onCancel?: () => void;
}) {
  const { viewer, group } = useGroup();
  const { state, reload, refresh } = useLoad(() => backend.groupPermissions(viewer, group.groupId), [group.groupId], PERMISSIONS_ROUTE);
  // A new grant that partly saved leaves no one else to choose, but its editor stays to retry.
  const [failedNew, setFailedNew] = useState(false);
  if (state.status === "loading") return <Loading rows={3} label="Loading permissions" />;
  if (state.status === "failed") return <Failed what="permissions" reference={state.reference} onRetry={reload} />;
  const people = splitPeople(state.data);
  const editing = id ? (people.holders.find((p) => p.id === id) ?? null) : null;
  if (id && !editing) return <Empty message="This member no longer has permissions to change." />;
  if (!id && people.candidates.length === 0 && !failedNew) return <Empty message="Everyone who can sign in already has permissions." />;
  return (
    <PermissionsEditor
      key={editing?.id ?? "new"}
      editing={editing}
      candidates={people.candidates}
      holders={people.holders}
      onSaved={onSaved}
      onFailed={() => {
        if (!id) setFailedNew(true);
        refresh();
        onFailed?.();
      }}
      onCancel={onCancel}
    />
  );
}

/** The editor on its own page, on a narrow window. */
export function PermissionEditorScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { group } = useGroup();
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
  if (!opensSection(group, "leader")) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  return (
    <>
      <Stack.Screen options={{ title: id ? "Edit permissions" : "Give permissions" }} />
      <Screen>
        <FreshPermissionsEditor
          id={id ?? null}
          onSaved={() => {
            permissionsSaved.leave(group.groupId, "Permissions saved.");
            if (mounted.current) router.back();
          }}
        />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  editor: { gap: space.lg },
  fromTeams: { gap: space.sm },
});
