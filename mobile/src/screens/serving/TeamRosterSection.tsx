import { useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { alertWords } from "@/ui/alertWords";
import { Icon } from "@/ui/Icon";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import type { ServingWriteResult, TeamRosterMember } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange, useServingChanges } from "@/member/servingChanges";
import { backend } from "@/services";
import { personInitials, personName } from "@/shared/servingDisplay";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice } from "./Notice";
import { hiddenLine, PERMISSION_TEAM_LINE, PERMISSION_TEAM_UNREAD, rosterRowActions, type RosterAccess } from "./teamManage";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";

/**
 * Who is on a team, with Add person and each row's actions for whoever may
 * change the roster. On a team's own page only people who are not team leads
 * can be removed; the Teams page adds the team lead switch.
 */
export function TeamRosterSection({
  teamId,
  teamName,
  access,
  leadToggles = false,
  isPrayerTeam,
  carriesPermissions,
  askSpouse = false,
  reread = 0,
  onCountChange,
}: {
  teamId: string;
  teamName: string;
  access: RosterAccess;
  /** The Teams page's switch for who leads the team. */
  leadToggles?: boolean;
  /** Whether this is the group's prayer team; undefined when that couldn't be read. */
  isPrayerTeam: boolean | undefined;
  /** Whether the team gives its members permissions; undefined when that couldn't be read. */
  carriesPermissions: boolean | undefined;
  /** Whether Add person asks about a spouse, as the team page does. */
  askSpouse?: boolean;
  reread?: number;
  onCountChange?: () => void;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(
    () => backend.servingTeamRoster(viewer, group, teamId),
    [group.groupId, teamId],
    ROUTE,
  );
  const [notice, setNotice] = useState<ServingWriteResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const pulled = useRef(reread);
  useEffect(() => {
    if (pulled.current === reread) return;
    pulled.current = reread;
    refresh();
  });
  useServingChanges(refresh);

  async function run(profileId: string, write: Promise<ServingWriteResult>) {
    setBusy(profileId);
    setNotice(null);
    const result = await write.catch(() => ({ ok: false, message: "Couldn't update the team roster. Try again." }));
    setBusy(null);
    if (result.message) setNotice(result);
    if (result.ok) {
      publishServingChange();
      onCountChange?.();
    }
  }

  function remove(member: TeamRosterMember) {
    const name = personName(member);
    Alert.alert(...alertWords(`Remove ${name} from ${teamName}?`, `They stay in ${group.name}.`, "Remove from team"), [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove from team",
        style: "destructive",
        onPress: () => void run(member.id, backend.servingSetMember({ id: member.id, name }, { id: teamId, name: teamName }, false)),
      },
    ], { cancelable: true });
  }

  function openMenu(member: TeamRosterMember) {
    const name = personName(member);
    const actions = rosterRowActions(access, leadToggles, member);
    const options: { label: string; run: () => void; destructive?: boolean }[] = [];
    if (actions.lead === "make") {
      options.push({ label: "Make team lead", run: () => void run(member.id, backend.servingSetLead(teamId, member.id, true)) });
    }
    if (actions.lead === "remove") {
      options.push({ label: "Remove as team lead", run: () => void run(member.id, backend.servingSetLead(teamId, member.id, false)) });
    }
    if (actions.remove) options.push({ label: "Remove from team", run: () => remove(member), destructive: true });
    const destructive = options.findIndex((o) => o.destructive);
    showActionSheet(
      {
        title: name,
        options: [...options.map((o) => o.label), "Cancel"],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: destructive >= 0 ? destructive : undefined,
      },
      (chosen) => options[chosen]?.run(),
    );
  }

  const addPerson = () =>
    router.push({
      pathname: `/g/${group.groupId}/group/serving/roster-add`,
      params: { teamId, name: teamName, ask: askSpouse ? "1" : "0" },
    } as Href);

  const read = state.status === "ready" ? state.data : null;
  const hidden = read ? hiddenLine(read.hiddenCount) : null;
  const canChange = access !== null;

  return (
    <View style={styles.section}>
      <View style={styles.heading}>
        <Text variant="heading" style={styles.headingText}>
          Team members
        </Text>
        {canChange ? (
          <Button kind="secondary" label="Add person" accessibilityLabel={`Add person to ${teamName}`} onPress={addPerson} testID="roster-add" />
        ) : null}
      </View>
      {canChange && isPrayerTeam === true ? (
        <Text variant="callout" color={colors.muted}>
          People on this team read requests shared with the prayer team.
        </Text>
      ) : null}
      {carriesPermissions === true ? (
        <Text variant="callout" color={colors.muted}>
          {PERMISSION_TEAM_LINE}
        </Text>
      ) : null}
      {!canChange && carriesPermissions === undefined ? (
        <Text variant="callout" color={colors.muted}>
          {PERMISSION_TEAM_UNREAD}
        </Text>
      ) : null}
      {!canChange && isPrayerTeam === undefined && carriesPermissions === false ? (
        <Text variant="callout" color={colors.muted}>
          Couldn’t check which team is the prayer team. Reload the page to change who is on this team.
        </Text>
      ) : null}
      {!canChange && isPrayerTeam === true && carriesPermissions === false ? (
        <Text variant="callout" color={colors.muted}>
          Only a leader or the team’s lead changes who is on the prayer team.
        </Text>
      ) : null}
      <Notice result={notice} />
      {state.status === "loading" ? <Loading rows={2} label="Loading members" /> : null}
      {state.status === "failed" ? <Failed what="the team roster" reference={state.reference} onRetry={reload} /> : null}
      {hidden ? (
        <Text variant="callout" color={colors.muted}>
          {hidden}
        </Text>
      ) : null}
      {read && read.members.length === 0 && read.hiddenCount === 0 ? (
        <Empty message={canChange ? "No one is on this team yet. Use Add person to build the roster." : "No one is on this team yet."} />
      ) : null}
      {read && read.members.length > 0 ? (
        <RowGroup>
          {read.members.map((m) => {
            const name = personName(m);
            const actions = rosterRowActions(access, leadToggles, m);
            const hasActions = actions.lead !== null || actions.remove;
            const detail = [m.is_leader ? "Team lead" : null, m.has_login ? null : "No account"].filter(Boolean).join(" · ");
            return (
              <Row
                key={m.id}
                label={name}
                detail={detail || null}
                leading={<Avatar initials={personInitials(m)} size={40} photo={m.avatar_url} />}
                disabled={busy !== null}
                onPress={hasActions ? () => openMenu(m) : undefined}
                accessibilityHint={hasActions ? "Opens this person's roster actions" : undefined}
                testID={`roster-${m.id}`}
                trailing={
                  hasActions ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Actions for ${name}`}
                      disabled={busy !== null}
                      onPress={() => openMenu(m)}
                      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                      testID={`roster-menu-${m.id}`}
                    >
                      <Icon name="more" size={20} tintColor={colors.clayText} />
                    </Pressable>
                  ) : undefined
                }
              />
            );
          })}
        </RowGroup>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.md },
  headingText: { flexShrink: 1 },
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center", marginRight: -space.sm },
  pressed: { opacity: 0.6 },
});
