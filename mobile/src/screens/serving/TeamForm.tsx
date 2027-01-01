import { Redirect, Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { alertWords } from "@/ui/alertWords";
import { ColorPickerField } from "@/ui/ColorPickerField";
import { Icon } from "@/ui/Icon";
import { useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View, type TextInputInstance } from "react-native";

import { managesTeams, type ServingTeamRow, type TeamFormInput } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { DEFAULT_LABEL_COLOR, pickedColor } from "@/screens/groupSettings/labelColor";
import { backend } from "@/services";
import { membersText } from "@/shared/deleteTeamCopy";
import { TEAM_REQUEST_COPY, requestSettingHelp } from "@/shared/teamRequests";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { ICON_CHOICES, iconChoice } from "./iconChoices";
import { canDeleteTeam, nextTeamOrder } from "./teamManage";
import { teamsPageNotice } from "./teamNotices";
import { TEAM_REQUESTS_NOT_CHANGED } from "./teamSettingsDraft";
import { TeamDot } from "./TeamList";

const ROUTE = "/g/[groupId]/group/serving/team-edit";

/** Where a new team's color starts: the brand's primary color, as on the web, which a new label also starts from. */
export const DEFAULT_TEAM_COLOR = DEFAULT_LABEL_COLOR;

export const SERVING_ROLE_HELP =
  "Lists this team on the Serving page with a roster everyone can see. Let people sign up from its Team settings once saved.";

export function teamForm(team: ServingTeamRow | null): TeamFormInput {
  return {
    name: team?.name ?? "",
    description: team?.description ?? "",
    color: team?.color || DEFAULT_TEAM_COLOR,
    icon: team ? team.icon || "users" : "users",
    is_serving_role: team?.is_serving_role ?? false,
  };
}

/** Add team, or Edit team when opened with a team's id. */
export function TeamForm() {
  const { teamId } = useLocalSearchParams<{ teamId?: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useLoad(() => backend.servingTeamsAdmin(viewer, group), [group.groupId], ROUTE);
  const title = teamId ? "Edit team" : "Add team";
  if (!managesTeams(group)) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  if (state.status === "ready") {
    const team = teamId ? state.data.teams.find((t) => t.id === teamId) : null;
    if (team !== undefined) {
      return (
        <TeamFields
          title={title}
          team={team}
          members={team ? (state.data.counts[team.id] ?? 0) : 0}
          deletable={!!team && canDeleteTeam({ isLeader: group.isLeader, prayerTeamId: state.data.prayerTeamId, permissionTeamIds: state.data.permissionTeamIds }, team.id)}
          nextOrder={nextTeamOrder(state.data.teams)}
          // Unread, the team is described by the stricter rule, as its roster is.
          requestsHelp={
            team
              ? requestSettingHelp({
                  isPrayerTeam: state.data.prayerTeamId === undefined || state.data.prayerTeamId === team.id,
                  givesPermissions: state.data.permissionTeamIds === undefined || state.data.permissionTeamIds.includes(team.id),
                })
              : null
          }
        />
      );
    }
  }
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the team" /> : null}
        {state.status === "failed" ? <Failed what="the team" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <Empty message="This team was deleted." /> : null}
      </Screen>
    </>
  );
}

function TeamFields({
  title,
  team,
  members,
  deletable,
  nextOrder,
  requestsHelp,
}: {
  title: string;
  team: ServingTeamRow | null;
  members: number;
  deletable: boolean;
  nextOrder: number;
  /** The help under "People can ask to join"; null for a team not added yet, which has no such switch. */
  requestsHelp: string | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { group } = useGroup();
  const router = useRouter();
  const [initial, setInitial] = useState(() => teamForm(team));
  const [form, setForm] = useState<TeamFormInput>(initial);
  const [requestsWere, setRequestsWere] = useState(team?.join_requests_open ?? false);
  const [requests, setRequests] = useState(requestsWere);
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const nameInput = useRef<TextInputInstance>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || requests !== requestsWere;
  const icon = iconChoice(form.icon);

  const set = <K extends keyof TeamFormInput>(key: K, value: TeamFormInput[K]) => {
    setForm((held) => ({ ...held, [key]: value }));
    setFailure(null);
  };

  function cancel() {
    if (!dirty || busy) {
      router.back();
      return;
    }
    Alert.alert(...alertWords("Leave without saving?", "Your changes to this team will be lost.", title), [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ], { cancelable: true });
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function finish(write: () => Promise<{ ok: boolean; message: string }>, fallback: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const result = await write().catch(() => ({ ok: false, message: fallback }));
    saving.current = false;
    setBusy(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    teamsPageNotice.leave(result);
    publishServingChange();
    router.back();
  }

  function save() {
    if (!form.name.trim()) {
      setNameError("Team name is required.");
      nameInput.current?.focus();
      return;
    }
    void finish(
      async () => {
        const saved = await backend.servingSaveTeam(group.groupId, team?.id ?? null, form, nextOrder);
        if (!saved.ok || !team || requests === requestsWere) return saved;
        // Written only by the server's function, which decides who may set it.
        const set = await backend.servingSetTeamRequests(team.id, requests).catch(() => ({ ok: false, message: "" }));
        if (set.ok) {
          setRequestsWere(requests);
          return saved;
        }
        // The team did save: it is the new baseline, and only the switch is left to try again.
        setInitial(form);
        publishServingChange();
        return { ok: false, message: TEAM_REQUESTS_NOT_CHANGED };
      },
      team ? "Couldn't save the team. Try again." : "Couldn't add the team. Try again.",
    );
  }

  function remove() {
    if (!team) return;
    Alert.alert(...alertWords(`Delete ${team.name}?`, membersText(members), "Delete team"), [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete team",
        style: "destructive",
        onPress: () => void finish(() => backend.servingDeleteTeam(group.groupId, team.id), "Couldn't delete the team. Try again."),
      },
    ], { cancelable: true });
  }

  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy && !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={save}>
          {busy ? (team ? "Saving…" : "Adding…") : team ? "Save" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="team-failure">
            {failure}
          </Text>
        ) : null}
        <Field
          ref={nameInput}
          label="Team name *"
          value={form.name}
          onChangeText={(name) => {
            set("name", name);
            setNameError(null);
          }}
          placeholder="e.g. Prayer Team"
          autoFocus={!team}
          editable={!busy}
          error={nameError}
          testID="team-name"
        />
        <Field
          label="Description"
          value={form.description}
          onChangeText={(description) => set("description", description)}
          multiline
          editable={!busy}
          testID="team-description"
        />
        <Card style={styles.group}>
          <View style={styles.colorRow}>
            <TeamDot color={form.color} />
            {/* A color picked mid-save would be dropped when the save closes the form. */}
            <ColorPickerField
              style={styles.picker}
              disabled={busy}
              selection={form.color || DEFAULT_TEAM_COLOR}
              onSelectionChange={(value) => {
                const color = pickedColor(value);
                if (color && !saving.current) set("color", color);
              }}
            />
          </View>
        </Card>
        <Card style={styles.group}>
          <View style={styles.iconHead}>
            <Text variant="bodyStrong">Icon</Text>
            <Text variant="callout" color={colors.muted}>
              {icon.icon ? icon.label : `${icon.label}, chosen on the web`}
            </Text>
          </View>
          <View style={styles.icons}>
            {ICON_CHOICES.map((choice) => {
              const chosen = choice.name === form.icon;
              const label = iconChoice(choice.name).label;
              return (
                <Pressable
                  key={choice.name}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: chosen, disabled: busy }}
                  disabled={busy}
                  onPress={() => set("icon", choice.name)}
                  style={[styles.icon, chosen && styles.iconChosen]}
                  testID={`team-icon-${choice.name}`}
                >
                  <Icon name={choice.icon} size={22} tintColor={chosen ? colors.onEspresso : colors.clayText} />
                </Pressable>
              );
            })}
          </View>
        </Card>
        <Card>
          <SwitchRow
            label="Serving role"
            detail={SERVING_ROLE_HELP}
            value={form.is_serving_role}
            onChange={(on) => set("is_serving_role", on)}
            disabled={busy}
            testID="team-serving-role"
          />
        </Card>
        {requestsHelp ? (
          <Card>
            <SwitchRow
              label={TEAM_REQUEST_COPY.setting}
              detail={requestsHelp}
              value={requests}
              onChange={(on) => {
                setRequests(on);
                setFailure(null);
              }}
              disabled={busy}
              testID="team-requests-open"
            />
          </Card>
        ) : null}
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
        {team && deletable ? (
          <Button kind="danger" label="Delete team" disabled={busy} onPress={remove} testID="team-delete" />
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    group: { gap: space.md },
    colorRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: MIN_TARGET },
    picker: { flex: 1 },
    iconHead: { gap: 2 },
    icons: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    icon: {
      width: MIN_TARGET + 4,
      height: MIN_TARGET + 4,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.md,
      backgroundColor: colors.sunken,
    },
    iconChosen: { backgroundColor: colors.espresso },
  }),
);
