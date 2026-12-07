import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, AppState, StyleSheet, View } from "react-native";

import type { PrayerTeamOption } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./ChoiceRows";
import { hiddenLine } from "./detailsDraft";
import { Notice, type NoticeMessage } from "./Notice";
import { SETTINGS_SECTIONS } from "./sections";

const rosterKey = (team: PrayerTeamOption) => JSON.stringify([team.memberNames, team.hiddenCount]);

/** Saves on its own: the prayer team is not part of Details' Save. */
export function PrayerTeamSection() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, updateData } = useLoad(() => backend.prayerTeamSetting(viewer, group.groupId), [group.groupId], "/g/[groupId]/settings/details");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  // Back from the web's Teams page, on a platform where the in-app browser resolves on open.
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  });
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") latestRefresh.current();
    });
    return () => subscription.remove();
  }, []);

  const setting = state.status === "ready" ? state.data : null;
  const teams = setting?.teams ?? [];
  const current = teams.find((t) => t.id === setting?.currentId) ?? null;
  const chosen = teams.find((t) => t.id === chosenId) ?? teams[0] ?? null;

  async function openTeams() {
    const section = SETTINGS_SECTIONS.find((s) => s.label === "Teams")!;
    if (section.app) {
      router.push(`/g/${group.groupId}/group/settings/${section.app}` as Href);
      return;
    }
    // A team added on the web page has to be read again to be offered here.
    await openWeb(`/g/${group.groupId}${section.href}`);
    refresh();
  }

  async function save(teamId: string | null) {
    setSaving(true);
    setNotice(null);
    const result = await backend
      .setPrayerTeam(viewer, group.groupId, teamId)
      .catch(() => ({ ok: false as const, message: "Couldn't save the prayer team. Try again." }));
    setSaving(false);
    if (!result.ok) {
      setNotice({ ok: false, message: result.message });
      return;
    }
    updateData((held) => ({ ...held, currentId: teamId }));
    setNotice({ ok: true, message: teamId ? "Prayer team turned on." : "Prayer team turned off." });
  }

  // The people confirmed are read now: another leader may have changed the team since the page opened.
  // They are read again on confirming, and a changed team is confirmed again.
  async function turnOn(chosenTeam: PrayerTeamOption, confirmed?: string) {
    setSaving(true);
    setNotice(null);
    const fresh = await backend.prayerTeamSetting(viewer, group.groupId).catch(() => null);
    setSaving(false);
    if (!fresh) {
      setNotice({ ok: false, message: "Couldn't load the team. Try again." });
      return;
    }
    updateData(() => fresh);
    // Another leader turned one on meanwhile; the page now shows it.
    if (fresh.currentId) return;
    const team = fresh.teams.find((t) => t.id === chosenTeam.id);
    if (!team) {
      setNotice({ ok: false, message: "That team was deleted. Choose another team." });
      return;
    }
    if (team.memberNames.length + team.hiddenCount === 0 || rosterKey(team) === confirmed) {
      void save(team.id);
      return;
    }
    const people = [...team.memberNames, hiddenLine(team.hiddenCount)].filter(Boolean).join("\n");
    Alert.alert(`Turn on ${team.name}?`, `These people will see requests shared with the prayer team.\n\n${people}`, [
      { text: "Cancel", style: "cancel" },
      { text: "Turn on prayer team", onPress: () => void turnOn(team, rosterKey(team)) },
    ]);
  }

  function turnOff() {
    Alert.alert("Turn off the prayer team?", "Requests shared with the prayer team will be readable only by the people who posted them.", [
      { text: "Cancel", style: "cancel" },
      { text: "Turn off prayer team", style: "destructive", onPress: () => void save(null) },
    ]);
  }

  return (
    <View style={styles.section}>
      <Text variant="heading" accessibilityRole="header">
        Prayer team
      </Text>
      <Text variant="callout" color={colors.muted}>
        Let members share a request with only the prayer team.
      </Text>
      <Notice notice={notice} />
      {state.status === "loading" ? <Loading rows={1} label="Loading the prayer team setting" /> : null}
      {state.status === "failed" ? <Failed what="the prayer team setting" reference={state.reference} onRetry={reload} /> : null}
      {setting && current ? (
        <Card style={styles.card}>
          <Text variant="body">
            <Text variant="bodyStrong">{current.name}</Text> is the prayer team.
          </Text>
          <Button kind="secondary" label="Turn off prayer team" disabled={saving} onPress={turnOff} />
        </Card>
      ) : null}
      {setting && !current && teams.length === 0 ? (
        <Card style={styles.card}>
          <Text variant="body">Add a team in Teams first.</Text>
          <Button kind="secondary" label="Teams" onPress={() => void openTeams()} />
        </Card>
      ) : null}
      {setting && !current && chosen ? (
        <>
          <ChoiceRows
            title="Team"
            options={teams.map((t) => ({ value: t.id, label: t.name }))}
            value={chosen.id}
            onChange={setChosenId}
            disabled={saving}
            testID="prayer-team"
          />
          <Button label="Turn on prayer team" disabled={saving} onPress={() => void turnOn(chosen)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  card: { gap: space.md },
});
