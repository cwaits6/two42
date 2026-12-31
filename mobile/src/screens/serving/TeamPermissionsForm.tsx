import { Redirect, Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import type { GroupPermission } from "@/data/groupPermissions";
import type { ServingTeamRow } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { Notice } from "@/screens/groupSettings/Notice";
import { PermissionChoices } from "@/screens/groupSettings/PermissionChoices";
import { usePermissionDraft } from "@/screens/groupSettings/usePermissionDraft";
import { backend } from "@/services";
import { teamLabel } from "@/shared/permissionSources";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { teamsPageNotice } from "./teamNotices";

/** Team permissions: what everyone on one team gets while they are on it. Only a leader of the group opens it. */
export function TeamPermissionsForm() {
  const { teamId } = useLocalSearchParams<{ teamId?: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  // A save can finish after the leader has gone back; going back then would close another page.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { state, reload, refresh } = useLoad(
    async () => {
      if (!group.isLeader) return null;
      const { teams, teamPermissions } = await backend.servingTeamsAdmin(viewer, group);
      // Never shown as none: a save against a guess could write nothing, or take away what was not seen.
      if (!teamPermissions) throw new Error("team permissions unread");
      return { teams, teamPermissions };
    },
    [group.groupId, group.isLeader],
    "/g/[groupId]/group/settings/team-permissions",
  );
  if (!group.isLeader) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const read = state.status === "ready" ? state.data : null;
  const team = read?.teams.find((t) => t.id === teamId);
  return (
    <>
      <Stack.Screen options={{ title: "Team permissions" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading permissions" /> : null}
        {state.status === "failed" ? <Failed what="team permissions" reference={state.reference} onRetry={reload} /> : null}
        {read && !team ? <Empty message="This team was deleted." /> : null}
        {read && team ? (
          <TeamFields
            key={team.id}
            team={team}
            held={read.teamPermissions[team.id] ?? []}
            source={read}
            onSaved={() => {
              teamsPageNotice.leave({ ok: true, message: "Permissions saved." });
              publishServingChange();
              if (mounted.current) router.back();
            }}
            onFailed={(message) => {
              if (!mounted.current) teamsPageNotice.leave({ ok: false, message });
              // Part of the save may have landed, and Teams lists what each team gives.
              publishServingChange();
              refresh();
            }}
            onReload={refresh}
          />
        ) : null}
      </Screen>
    </>
  );
}

function TeamFields({
  team,
  held,
  source,
  onSaved,
  onFailed,
  onReload,
}: {
  team: ServingTeamRow;
  held: readonly GroupPermission[];
  source: object;
  onSaved: () => void;
  onFailed: (message: string) => void;
  onReload: () => void;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const { ticks, setTicks, saving, stale, notice, save } = usePermissionDraft({
    opened: held,
    held,
    source,
    write: (before, after) => backend.saveTeamPermissions(viewer, group.groupId, team.id, before, after),
    onSaved,
    onFailed,
  });
  return (
    <View style={styles.editor}>
      <Text variant="title" accessibilityRole="header">
        {`Permissions for ${teamLabel(team.name)}`}
      </Text>
      <Text variant="callout" color={colors.muted}>
        Everyone on this team gets these while they are on it. Only a leader changes who is on a team that gives permissions.
      </Text>
      <Notice notice={notice} />
      <PermissionChoices ticks={ticks} onChange={setTicks} disabled={saving} />
      <Button
        label={saving ? "Saving…" : "Save permissions"}
        disabled={saving || stale}
        onPress={() => void save()}
        testID="team-permissions-save"
      />
      {stale ? <Button kind="secondary" label="Load the latest permissions" onPress={onReload} testID="team-permissions-reload" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ editor: { gap: space.lg } });
