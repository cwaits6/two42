import { Redirect, Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { managesTeams, type ServingTeamRow, type ServingTeamsAdminRead, type ServingWriteResult } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange, useServingChanges } from "@/member/servingChanges";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { PERMISSION_COPY } from "@/shared/permissions";
import { teamGivenPermissions } from "@/shared/permissionSources";
import { memberCountText } from "@/shared/teamsCopy";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card, PressableCard } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { readOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { AddFab } from "@/ui/AddFab";

import { Notice } from "./Notice";
import { teamsPageAccess } from "./teamManage";
import { teamsPageNotice } from "./teamNotices";
import { TeamDot } from "./TeamList";
import { TeamRosterSection } from "./TeamRosterSection";

const ROUTE = "/g/[groupId]/group/settings/teams";

function Badge({ label }: { label: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.badge}>
      <Text variant="caption" color={colors.subtle}>
        {label}
      </Text>
    </View>
  );
}

/** "Members get: Calendar, Announcements" for a team that gives permissions; null for one that gives none, or none this app knows. */
function membersGet(read: ServingTeamsAdminRead, team: ServingTeamRow): string | null {
  const given = teamGivenPermissions([{ name: team.name, permissions: read.teamPermissions?.[team.id] ?? [] }]);
  return given.length > 0 ? `Members get: ${given.map((permission) => PERMISSION_COPY[permission].name).join(", ")}` : null;
}

/** Group settings › Teams: the group's teams, their rosters and settings, Serving emails and Who has served. */
export function TeamsAdmin() {
  const colors = useColors();
  const styles = useStyles();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const allowed = managesTeams(group);
  const { state, reload, refresh, refreshing } = useLoad(() => backend.servingTeamsAdmin(viewer, group), [group.groupId], ROUTE);
  const [notice, setNotice] = useState<ServingWriteResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [pulls, setPulls] = useState(0);
  const base = `/g/${group.groupId}/group/serving`;
  const selection = useSelection<string>((teamId) => ({ pathname: `${base}/team-members`, params: { teamId } }) as Href);

  const takeNotice = useCallback(() => {
    const left = teamsPageNotice.take();
    if (left) setNotice(left);
  }, [setNotice]);
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      takeNotice();
      if (seen.current) refresh();
      seen.current = true;
    }, [takeNotice, refresh]),
  );
  // A form closed during its save leaves its result after this page has the focus again.
  useServingChanges(() => {
    takeNotice();
    refresh();
  });

  // A move is read out from the list read after it, so another leader's move at the same time is counted too.
  const moved = useRef<{ teamId: string; before: ServingTeamsAdminRead } | null>(null);
  const read = state.status === "ready" ? state.data : null;
  // A refresh can land while the menu or the write is open, so the menu's own list may not be the last one before the move.
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
    const move = moved.current;
    if (!move || !read || (refreshing && read === move.before)) return;
    moved.current = null;
    const index = read === move.before ? -1 : read.teams.findIndex((team) => team.id === move.teamId);
    if (index >= 0) readOutOnAndroid(`${read.teams[index].name}, ${index + 1} of ${read.teams.length}`);
  }, [read, refreshing]);

  const add = () => router.push(`${base}/team-edit` as Href);
  const edit = (team: ServingTeamRow) => router.push({ pathname: `${base}/team-edit`, params: { teamId: team.id } } as Href);
  const settings = (team: ServingTeamRow) =>
    router.push({ pathname: `${base}/team-settings`, params: { teamId: team.id, from: "teams" } } as Href);

  const permissions = (team: ServingTeamRow) =>
    router.push({ pathname: `/g/${group.groupId}/group/settings/team-permissions`, params: { teamId: team.id } } as Href);

  async function move(read: ServingTeamsAdminRead, index: number, by: -1 | 1) {
    const team = read.teams[index];
    const other = read.teams[index + by];
    if (!team || !other) return;
    setBusy(true);
    setNotice(null);
    const result = await backend
      .servingMoveTeam(group.groupId, team, other)
      .catch(() => ({ ok: false, message: "Couldn't reorder teams. Try again." }));
    setBusy(false);
    if (result.message) setNotice(result);
    if (result.ok) {
      if (latest.current) moved.current = { teamId: team.id, before: latest.current };
      publishServingChange();
    }
    refresh();
  }

  function openMenu(read: ServingTeamsAdminRead, index: number) {
    const team = read.teams[index];
    const options: { label: string; run: () => void }[] = [{ label: "Members", run: () => selection.open(team.id) }];
    if (team.is_serving_role) options.push({ label: "Team settings", run: () => settings(team) });
    // Giving a team permissions is a leader's, like giving a person them.
    if (group.isLeader && read.teamPermissions) options.push({ label: "Team permissions", run: () => permissions(team) });
    options.push({ label: "Edit", run: () => edit(team) });
    if (index > 0) options.push({ label: "Move up", run: () => void move(read, index, -1) });
    if (index < read.teams.length - 1) options.push({ label: "Move down", run: () => void move(read, index, 1) });
    showActionSheet(
      { title: team.name, options: [...options.map((o) => o.label), "Cancel"], cancelButtonIndex: options.length },
      (chosen) => options[chosen]?.run(),
    );
  }

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const selected = read && selection.selected ? read.teams.find((t) => t.id === selection.selected) : undefined;

  const list = read ? (
    <View style={styles.list}>
      {read.teams.length === 0 ? <Empty message="No teams yet." action={{ label: "Add team", onPress: add }} /> : null}
      {read.teams.map((team, index) => (
        <PressableCard
          key={team.id}
          selected={selection.selected === team.id}
          disabled={busy}
          onPress={() => selection.open(team.id)}
          onLongPress={() => openMenu(read, index)}
          accessibilityRole="button"
          accessibilityLabel={[
            team.name,
            team.is_serving_role ? "Serving role" : null,
            team.id === read.prayerTeamId ? "Prayer team" : null,
            team.description,
            memberCountText(read.counts[team.id] ?? 0),
            membersGet(read, team),
          ]
            .filter(Boolean)
            .join(", ")}
          accessibilityHint="Opens the team's members"
          testID={`teams-team-${team.id}`}
          style={styles.card}
        >
          <View style={styles.cardHead}>
            <TeamDot color={team.color} />
            <View style={styles.cardText}>
              <Text variant="heading">{team.name}</Text>
              {team.is_serving_role || team.id === read.prayerTeamId ? (
                <View style={styles.badges}>
                  {team.is_serving_role ? <Badge label="Serving role" /> : null}
                  {team.id === read.prayerTeamId ? <Badge label="Prayer team" /> : null}
                </View>
              ) : null}
              {team.description ? (
                <Text variant="callout" color={colors.muted}>
                  {team.description}
                </Text>
              ) : null}
              <Text variant="callout" color={colors.muted}>
                {memberCountText(read.counts[team.id] ?? 0)}
              </Text>
              {membersGet(read, team) ? (
                <Text variant="callout" color={colors.muted}>
                  {membersGet(read, team)}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Actions for ${team.name}`}
              disabled={busy}
              onPress={() => openMenu(read, index)}
              style={({ pressed }) => [styles.more, pressed && styles.pressed]}
              testID={`teams-menu-${team.id}`}
            >
              <Icon name="more" size={20} tintColor={colors.clayText} />
            </Pressable>
          </View>
        </PressableCard>
      ))}
    </View>
  ) : null;

  return (
    <>
      <Stack.Screen options={{ title: "Teams" }} />
      {Platform.OS === "android" ? (
        <AddFab label="Add team" onPress={add} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add team" onPress={add} />
        </Stack.Toolbar>
      )}
      <Screen
        onRefresh={() => {
          refresh();
          setPulls((n) => n + 1);
        }}
        refreshing={refreshing}
        wide={selection.wide}
      >
        <Text variant="callout" color={colors.muted}>
          {`Greeters, setup and other serving teams in ${group.name}.`}
        </Text>
        <Notice result={notice} />
        {state.status === "loading" ? <Loading rows={3} label="Loading teams" /> : null}
        {state.status === "failed" ? <Failed what="teams" reference={state.reference} onRetry={reload} /> : null}
        {read && !read.teamPermissions ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert">
            {failureMessage("load team permissions")}
          </Text>
        ) : null}
        {read ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a team to see its members."
            list={list}
            detail={
              selected ? (
                <DetailPane>
                  <Text variant="title">{selected.name}</Text>
                  <TeamRosterSection
                    key={selected.id}
                    teamId={selected.id}
                    teamName={selected.name}
                    access={teamsPageAccess({ isLeader: group.isLeader, managesTeams: allowed, ledTeamIds: read.ledTeamIds, prayerTeamId: read.prayerTeamId, permissionTeamIds: read.permissionTeamIds }, selected.id)}
                    leadToggles
                    isPrayerTeam={read.prayerTeamId === undefined ? undefined : read.prayerTeamId === selected.id}
                    carriesPermissions={read.permissionTeamIds?.includes(selected.id)}
                    reread={pulls}
                    onCountChange={refresh}
                  />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
        {read && group.isLeader ? (
          <ServingEmails
            read={read}
            onSaved={(result) => {
              setNotice(result);
              // Replaces a read that started before the save and would put the old setting back.
              if (result.ok) refresh();
            }}
          />
        ) : null}
        {read ? (
          <RowGroup>
            <Row
              icon="chart"
              label="Who has served"
              onPress={() => router.push(`${base}/stats` as Href)}
              accessibilityHint="Opens how often each member has served"
              testID="teams-stats"
            />
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}

/** The group's serving email setting, which only leaders change. */
function ServingEmails({ read, onSaved }: { read: ServingTeamsAdminRead; onSaved: (result: ServingWriteResult) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const [saved, setSaved] = useState(read.linkMode);
  const [chosen, setChosen] = useState(read.linkMode);
  const [busy, setBusy] = useState(false);
  // Taken from every new read, even one matching an earlier value; an unsaved choice stays.
  const [lastRead, setLastRead] = useState(read);
  if (read !== lastRead) {
    setLastRead(read);
    if (read.linkMode !== null) {
      setSaved(read.linkMode);
      if (chosen === saved) setChosen(read.linkMode);
    }
  }

  async function save() {
    if (!chosen) return;
    setBusy(true);
    const result = await backend
      .servingSaveLinkMode(viewer, group.groupId, chosen)
      .catch(() => ({ ok: false, message: "Couldn't save the email setting. Try again." }));
    setBusy(false);
    onSaved(result);
    if (result.ok) setSaved(chosen);
  }

  return (
    <View style={styles.section}>
      <Text variant="heading">Serving emails</Text>
      {chosen === null ? (
        <Card>
          <Text variant="bodyStrong" color={colors.danger}>
            Couldn’t load the serving email setting.
          </Text>
        </Card>
      ) : (
        <Card style={styles.section}>
          <SwitchRow
            label="Let people respond from the email without signing in"
            detail="The buttons in serving emails work straight away. Turn this off to ask people to sign in first."
            value={chosen === "signed"}
            onChange={(on) => setChosen(on ? "signed" : "login")}
            disabled={busy}
          />
          <Button label="Save setting" busy={busy} disabled={chosen === saved} onPress={() => void save()} testID="teams-link-mode-save" />
        </Card>
      )}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    list: { gap: space.md },
    card: { gap: space.sm },
    cardHead: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
    cardText: { flex: 1, gap: space.xs },
    badges: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    badge: { borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 2, backgroundColor: colors.sunken },
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center", marginRight: -space.sm },
    pressed: { opacity: 0.6 },
    section: { gap: space.md },
  }),
);
