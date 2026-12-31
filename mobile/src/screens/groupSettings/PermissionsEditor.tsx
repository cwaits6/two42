import { Redirect, Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { PermissionPerson } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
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
  const colors = useColors();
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
});
