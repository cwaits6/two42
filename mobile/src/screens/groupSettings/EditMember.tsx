import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { GroupLabel, MemberAdmin, MemberRole, Membership } from "@/data/peopleBackend";
import type { DirectoryPerson, GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { OTHER_GROUPS } from "@/shared/memberAccountCopy";
import {
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/shared/memberWithoutAccount";
import {
  leaderHelp,
  MEMBER_SINCE_LABEL,
  memberSinceErrors,
  memberSinceParts,
  memberSinceStatus,
  type MemberDates,
  type MemberSince,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/shared/memberSince";
import { displayName } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { todayIn } from "@/shared/servingDates";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { FormTitle } from "@/ui/FormTitle";
import { Row, RowGroup } from "@/ui/Row";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { AccountActions } from "../memberAccount/AccountActions";
import { MemberSinceFields } from "../MemberSinceFields";
import { ChoiceRows } from "./ChoiceRows";
import { editChanges, hasChanges } from "./editChanges";
import { LabelDot } from "./LabelDot";
import { changesRole, memberActions } from "./memberActions";
import { managedGroup } from "./MemberMenu";
import { memberChanged, rosterChanged } from "./peopleChanges";
import { WithoutAccountFields, type WithoutAccountFieldsHandle } from "./WithoutAccountFields";

const ROLE_OPTIONS: { value: MemberRole; label: string }[] = [
  { value: "leader", label: "Leader" },
  { value: "member", label: "Member" },
];

type Loaded = {
  admin: MemberAdmin;
  person: DirectoryPerson | undefined;
  orgName: string;
  /** The person's dates, for a leader alone; undefined for someone who hides their details. */
  dates: MemberDates | undefined;
  /** Who set or cleared the date last, when the leader can see that person by name. */
  changedByName: string | null;
};

/** Edit member: a member without an account's details, a leader's role change, and the group's labels. */
export function EditMember() {
  const { personId, group: groupId } = useLocalSearchParams<{ personId: string; group?: string }>();
  const { viewer } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const group = managedGroup(groups, groupId);
  const { state, reload } = useLoad<Loaded | null>(
    async () => {
      if (!group) return null;
      const [admin, directory, groupDates] = await Promise.all([
        backend.memberAdmin(viewer, group.groupId),
        backend.directory(viewer, groups.map((g) => g.groupId)),
        group.isLeader ? backend.groupDates(viewer, group.groupId) : null,
      ]);
      const dates = groupDates?.[personId];
      const changedBy = dates?.changedBy ? directory.people.find((p) => p.id === dates.changedBy) : undefined;
      return {
        admin,
        person: directory.people.find((p) => p.id === personId),
        orgName: directory.orgName,
        dates,
        changedByName: changedBy ? displayName(changedBy) : null,
      };
    },
    [group?.groupId, personId],
    "/g/[groupId]/directory",
  );
  const loaded = state.status === "ready" ? state.data : null;
  const membership = loaded?.admin.memberships.find((m) => m.profileId === personId);
  const noAccount = !!loaded?.admin.noAccount.includes(personId);
  const allowed =
    !!group &&
    !!loaded &&
    memberActions({ group, viewerId: viewer.userId, membership, noAccount, labelCount: loaded.admin.labels.length }).edit;

  if (group && loaded && allowed && membership && loaded.person) {
    return (
      <EditFields
        group={group}
        person={loaded.person}
        orgName={loaded.orgName}
        dates={loaded.dates}
        changedByName={loaded.changedByName}
        membership={membership}
        labels={loaded.admin.labels}
        applied={loaded.admin.applied[personId] ?? []}
        noAccount={noAccount}
        isSelf={personId === viewer.userId}
      />
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: "Edit member" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Edit member" />
        {state.status === "loading" ? <Loading rows={2} label="Loading this member" /> : null}
        {state.status === "failed" ? <Failed what="this member" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <Empty message="This person isn’t in the group anymore." /> : null}
      </Screen>
    </>
  );
}

function EditFields({
  group,
  person,
  orgName,
  dates,
  changedByName,
  membership,
  labels,
  applied,
  noAccount,
  isSelf,
}: {
  group: GroupMembership;
  person: DirectoryPerson;
  orgName: string;
  dates: MemberDates | undefined;
  changedByName: string | null;
  membership: Membership;
  labels: GroupLabel[];
  applied: string[];
  noAccount: boolean;
  isSelf: boolean;
}) {
  const colors = useColors();
  const { viewer, group: active } = useGroup();
  const router = useRouter();
  // Read apart from the form: until it is known, and when it can't be read, the rest still works.
  const { state: account } = useLoad(
    async () => (noAccount ? backend.convertibleMembers(group.groupId) : null),
    [group.groupId, noAccount],
    "/g/[groupId]/directory",
  );
  const convertible = account.status === "ready" ? account.data?.includes(person.id) : undefined;
  // A hidden person's row carries no email or phone, so this form shows and saves the name alone.
  const initialDetails: WithoutAccountDraft | null = noAccount
    ? { firstName: person.first_name ?? "", lastName: person.last_name ?? "", email: person.email ?? "", phone: formatPhone(person.phone_mobile) }
    : null;
  const [draftRole, setDraftRole] = useState<MemberRole>(membership.role);
  const [draftLabels, setDraftLabels] = useState<ReadonlySet<string>>(new Set(applied));
  // The role and labels as saved, which move with each write that lands so a retry sends only the rest.
  const [savedRole, setSavedRole] = useState<MemberRole>(membership.role);
  const [savedLabels, setSavedLabels] = useState<readonly string[]>(applied);
  const [details, setDetails] = useState<WithoutAccountDraft | null>(initialDetails);
  // What the profile holds: a save that wrote the details and then failed on a label stays open,
  // and a second try compares against what it wrote.
  const [saved, setSaved] = useState<WithoutAccountDraft | null>(initialDetails);
  // Only a leader sets the date, and never for someone who hides their details.
  const showsSince = group.isLeader && !person.hidden && !!dates;
  const [sinceParts, setSinceParts] = useState<MemberSinceParts>(() => memberSinceParts(dates?.since ?? null));
  const [savedSince, setSavedSince] = useState<MemberSince | null>(dates?.since ?? null);
  const [sinceErrors, setSinceErrors] = useState<MemberSinceErrors>({});
  // The line names who set the date as loaded; after a save here it goes until the form is opened again.
  const [sinceStatus, setSinceStatus] = useState(() => memberSinceStatus(dates, () => changedByName));
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const fields = useRef<WithoutAccountFieldsHandle>(null);
  const name = displayName(person);
  const changes = editChanges({
    role: savedRole,
    draftRole,
    applied: savedLabels,
    draftLabels,
    saved,
    details,
    since: showsSince ? { saved: savedSince, parts: sinceParts } : null,
  });
  const dirty = hasChanges(changes);

  function toggle(id: string) {
    setDraftLabels((held) => {
      const next = new Set(held);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function cancel() {
    if (!dirty || busy) {
      router.back();
      return;
    }
    Alert.alert("Leave without saving?", "Your changes to this member will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ]);
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function save() {
    if (saving.current) return;
    if (details) {
      const found = validateWithoutAccountDraft(details);
      setErrors(found);
      if (Object.keys(found).length > 0) {
        fields.current?.focusFirstError(found);
        return;
      }
    }
    if (showsSince) {
      const found = memberSinceErrors(sinceParts, todayIn(viewer.timeZone));
      setSinceErrors(found);
      if (Object.keys(found).length > 0) return;
    }
    if (!dirty) {
      router.back();
      return;
    }
    saving.current = true;
    setBusy(true);
    setFailure(null);
    let changed = false;
    try {
      if (changes.details) {
        const refused = await backend.saveMemberWithoutAccount(group.groupId, person.id, changes.details, person.hidden === true);
        if (refused) {
          setErrors(refused);
          fields.current?.focusFirstError(refused);
          return;
        }
        changed = true;
        setSaved(changes.details);
      }
      const problems: string[] = [];
      if (changes.role) {
        const result = await backend.setMemberRole(viewer, group.groupId, membership.id, changes.role);
        if (result.ok) {
          changed = true;
          setSavedRole(changes.role);
        } else problems.push(result.message);
      }
      if (changes.add.length > 0 || changes.remove.length > 0) {
        const result = await backend.setMemberLabels(viewer, group.groupId, membership.id, changes.add, changes.remove);
        const added = result.ok ? changes.add : result.added;
        const removed = result.ok ? changes.remove : result.removed;
        if (added.length > 0 || removed.length > 0) {
          changed = true;
          setSavedLabels((held) => [...held.filter((id) => !removed.includes(id)), ...added]);
        }
        if (!result.ok) problems.push(result.message);
      }
      if (changes.memberSince) {
        const result = await backend.saveMemberSince(viewer, group.groupId, person.id, changes.memberSince.date);
        if (result.ok) {
          changed = true;
          setSavedSince(changes.memberSince.date);
          setSinceStatus(null);
        } else if (result.errors) {
          setSinceErrors(result.errors);
          problems.push(result.message);
        } else problems.push(result.message);
      }
      if (problems.length > 0) {
        setFailure(problems[0]);
        return;
      }
      memberChanged(person.id, "Member updated.");
      changed = false;
      router.back();
    } catch {
      setFailure(failureMessage("save this member", "network"));
    } finally {
      saving.current = false;
      setBusy(false);
      // What landed before a refusal shows beneath once the form closes.
      if (changed) rosterChanged();
    }
  }

  /** The form takes this page's place, so no address kept here can be saved over the one it sends to. */
  function open(form: "invite-member" | "link-account") {
    router.replace({ pathname: `/g/${active.groupId}/directory/${form}/${person.id}`, params: { group: group.groupId } } as Href);
  }

  return (
    <>
      <Stack.Screen options={{ title: "Edit member", gestureEnabled: !busy && !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void save()}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Edit member" />
        <Text variant="heading">{name}</Text>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="edit-member-failure">
            {failure}
          </Text>
        ) : null}
        {details ? (
          <WithoutAccountFields
            ref={fields}
            draft={details}
            errors={errors}
            disabled={busy}
            nameOnly={person.hidden}
            onChange={(next, field) => {
              setDetails(next);
              setErrors((held) => withoutFieldError(held, field));
            }}
          />
        ) : null}
        {convertible === undefined ? null : (
          <View style={styles.section}>
            <Text variant="heading">two42 account</Text>
            {convertible ? (
              <AccountActions
                disabled={busy}
                unsaved={dirty}
                onInvite={() => open("invite-member")}
                onLink={group.isLeader ? () => open("link-account") : undefined}
              />
            ) : (
              <Text variant="body" color={colors.muted}>
                {OTHER_GROUPS}
              </Text>
            )}
          </View>
        )}
        {changesRole(group, noAccount) ? (
          <View style={styles.section}>
            <ChoiceRows title="Role" options={ROLE_OPTIONS} value={draftRole} onChange={setDraftRole} disabled={busy || isSelf} testID="member-role" />
            {isSelf ? (
              <Text variant="callout" color={colors.muted}>
                Another leader can change your role.
              </Text>
            ) : null}
          </View>
        ) : null}
        {showsSince ? (
          <View style={styles.section}>
            <Text variant="heading">{MEMBER_SINCE_LABEL}</Text>
            <MemberSinceFields
              parts={sinceParts}
              errors={sinceErrors}
              disabled={busy}
              testID="member-since"
              onChange={(parts) => {
                setSinceParts(parts);
                setSinceErrors({});
              }}
            />
            <Text variant="callout" color={colors.muted}>
              {leaderHelp(group.name)}
            </Text>
            {sinceStatus ? (
              <Text variant="callout" color={colors.muted} testID="member-since-status">
                {sinceStatus}
              </Text>
            ) : null}
          </View>
        ) : null}
        {labels.length > 0 ? (
          <RowGroup title="Labels">
            {labels.map((label) => {
              const on = draftLabels.has(label.id);
              return (
                <Row
                  key={label.id}
                  label={label.name}
                  leading={<LabelDot color={label.color} />}
                  selected={on}
                  disabled={busy}
                  onPress={() => toggle(label.id)}
                  trailing={on ? <Icon name="check" size={18} tintColor={colors.clayText} /> : <></>}
                  testID={`member-label-${label.id}`}
                />
              );
            })}
          </RowGroup>
        ) : null}
        <Text variant="callout" color={colors.muted}>
          {details
            ? `The ${person.hidden ? "name shows" : "name, email and phone show"} everywhere in ${orgName}. Labels are for ${group.name} only.`
            : `In ${group.name} only. Their ${orgName} profile does not change.`}
        </Text>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
});
