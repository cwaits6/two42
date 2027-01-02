import { Stack, useRouter } from "expo-router";
import { useHoldBack } from "@/screens/churchAdmin/useHoldBack";
import { Icon } from "@/ui/Icon";
import { useState } from "react";
import { Platform } from "react-native";

import { useMember, useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import {
  GROUP_DESCRIPTION_MAX,
  GROUP_NAME_MAX,
  validateGroupDescription,
  validateGroupName,
  type CreationAction,
} from "@/shared/groupCreation";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { matchingLeaders } from "./formRules";
import { groupNotice } from "./groupNotice";

const ROUTE = "/find-a-group/add";

/** How many matches the Leader search lists, so the form stays one screen long. */
const LEADER_MATCHES = 8;

/** A church admin's choice of the new group's leader: themselves until they pick someone else. */
function LeaderPicker({ leaderId, onChoose }: { leaderId: string; onChoose: (id: string) => void }) {
  const colors = useColors();
  const viewer = useViewer();
  const { state, reload } = useLoad(() => backend.leaderChoices(viewer), [viewer.userId], ROUTE);
  const [query, setQuery] = useState("");
  const check = <Icon name="check" size={18} tintColor={colors.clayText} />;
  const own = displayName({ first_name: viewer.firstName, preferred_name: viewer.preferredName, last_name: viewer.lastName, suffix: viewer.suffix });
  const choices = state.status === "ready" ? state.data : [];
  const chosen = choices.find((choice) => choice.id === leaderId)?.name ?? own;
  const matches = matchingLeaders(choices, query).slice(0, LEADER_MATCHES);

  return (
    <Card>
      <Text variant="heading">Leader</Text>
      <Text variant="body" testID="group-leader">
        {chosen}
      </Text>
      {state.status === "loading" ? <Loading rows={1} label="Loading the member list" /> : null}
      {state.status === "failed" ? <Failed what="the member list" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" ? (
        <Field
          label="Search members"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="search"
          hint="If you choose someone else, you will not be a member of the group."
        />
      ) : null}
      {query.trim() && state.status === "ready" && matches.length === 0 ? (
        <Text variant="callout" color={colors.muted}>
          No one matches your search.
        </Text>
      ) : null}
      {matches.length > 0 ? (
        <RowGroup>
          {matches.map((choice) => (
            <Row
              key={choice.id}
              label={choice.name}
              selected={choice.id === leaderId}
              trailing={choice.id === leaderId ? check : undefined}
              onPress={() => {
                onChoose(choice.id);
                setQuery("");
              }}
            />
          ))}
        </RowGroup>
      ) : null}
    </Card>
  );
}

/**
 * Add a group, or Request a group where the church reviews new groups. The database decides
 * whether either is allowed; `kind` only picks the words and which of the two is sent.
 */
export function GroupForm({ kind }: { kind: CreationAction["kind"] }) {
  const colors = useColors();
  const viewer = useViewer();
  const { reload: reloadMemberships } = useMember();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [leaderId, setLeaderId] = useState(viewer.userId);
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useHoldBack(busy);
  const creating = kind === "create";
  const picksLeader = creating && viewer.role === "admin";

  // An edit makes that field's error and the last failure stale.
  function edit(field: "name" | "description", set: (value: string) => void) {
    return (value: string) => {
      set(value);
      setErrors(({ [field]: _stale, ...rest }) => rest);
      setFailure(null);
    };
  }

  async function submit() {
    if (busy) return;
    const checkedName = validateGroupName(name);
    const checkedDescription = validateGroupDescription(description);
    if (!checkedName.ok || !checkedDescription.ok) {
      setErrors({
        ...(!checkedName.ok && { name: checkedName.reason }),
        ...(!checkedDescription.ok && { description: checkedDescription.reason }),
      });
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    const group = { name: checkedName.value, description: checkedDescription.value };
    if (creating) {
      const added = await backend.addGroup(viewer, group, picksLeader ? leaderId : null);
      setBusy(false);
      if (!added.ok) {
        setFailure(added.message);
        return;
      }
      groupNotice.leave("Group created.");
      // The new group is one of the member's own unless a church admin named another leader.
      if (added.viewerIsLeader) reloadMemberships();
      router.back();
      return;
    }
    const requested = await backend.requestGroup(viewer, group);
    setBusy(false);
    if (requested.ok) {
      groupNotice.leave("Request sent. A church admin will review it.");
      router.back();
    } else if (requested.closed) {
      // The list reads the church's setting again as the form closes, so the button goes too.
      groupNotice.leave(requested.message, true);
      router.back();
    } else {
      setFailure(requested.message);
    }
  }

  return (
    <>
      {/* Closed mid-submit, the submit's own close would then dismiss the screen underneath. */}
      <Stack.Screen
        options={{ title: creating ? "Add a group" : "Request a group", gestureEnabled: !busy }}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void submit()}>
          {creating ? "Add group" : "Send request"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <Text variant="callout" color={colors.muted}>
          {creating
            ? "The group starts with its leader and an empty roster."
            : "A church admin reviews the request. The group opens once it is approved."}
        </Text>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="group-form-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          <Field
            label="Group name *"
            value={name}
            onChangeText={edit("name", setName)}
            placeholder="e.g. Men's Breakfast"
            maxLength={GROUP_NAME_MAX}
            error={errors.name}
            autoFocus
            // At the largest text the example is wider than Android's one-line box, which would cut it off.
            // A box that wraps also keeps the line breaks of pasted text, and a name has none.
            {...(Platform.OS === "android" && {
              whole: true,
              submitBehavior: "blurAndSubmit",
              onChangeText: (value: string) => edit("name", setName)(value.replace(/[\r\n]+/g, " ")),
            })}
            testID="group-name"
          />
          <Field
            label="Meeting time and place"
            value={description}
            onChangeText={edit("description", setDescription)}
            placeholder="e.g. Saturdays, 8:00 am · Fellowship Hall"
            maxLength={GROUP_DESCRIPTION_MAX}
            error={errors.description}
            multiline
            testID="group-meeting"
          />
        </Card>
        {picksLeader ? <LeaderPicker leaderId={leaderId} onChoose={setLeaderId} /> : null}
      </Screen>
    </>
  );
}
