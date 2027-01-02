import { useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon } from "@/ui/Icon";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { managesMembers } from "@/data/peopleBackend";
import type { DirectoryPerson, GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

import { memberActions } from "./memberActions";
import { Notice, type NoticeMessage } from "./Notice";
import { memberChanged, memberChangedMessage, rosterChanges } from "./peopleChanges";

/** The group a Directory entry was opened for, when the viewer manages its members. */
export function managedGroup(groups: GroupMembership[], groupId: string | null | undefined): GroupMembership | null {
  const group = groupId ? groups.find((g) => g.groupId === groupId) : undefined;
  return group && managesMembers(group) ? group : null;
}

/**
 * A person's member actions in one group, as the web's Members tab offers them: Edit member and
 * Remove from group in a menu. Shown only to someone who manages the group's members, for someone in it.
 */
export function useMemberMenu(person: DirectoryPerson, managed: GroupMembership | null, orgName: string) {
  const { viewer, group: active } = useGroup();
  const router = useRouter();
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const { state, refresh } = useLoad(
    () => (managed ? backend.memberAdmin(viewer, managed.groupId) : Promise.resolve(null)),
    [managed?.groupId],
    "/g/[groupId]/directory",
  );
  useEffect(
    () =>
      rosterChanges.subscribe(() => {
        const message = memberChangedMessage(person.id);
        if (message) setNotice({ ok: true, message });
        refresh();
      }),
    [refresh, person.id],
  );
  const admin = state.status === "ready" ? state.data : null;
  const membership = admin?.memberships.find((m) => m.profileId === person.id);
  const noAccount = !!admin?.noAccount.includes(person.id);
  const actions =
    managed && admin
      ? memberActions({ group: managed, viewerId: viewer.userId, membership, noAccount, labelCount: admin.labels.length })
      : { edit: false, remove: false, selfNote: null };
  const name = displayName(person);

  function remove() {
    if (!managed || !membership) return;
    Alert.alert(`Remove ${name} from this group?`, `They keep their ${orgName} profile and stay in their other groups.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove from group",
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          setNotice(null);
          const result = await backend
            .removeGroupMember(viewer, managed.groupId, membership.id)
            .catch(() => ({ ok: false as const, message: failureMessage("remove this member", "network") }));
          setBusy(false);
          if (!result.ok) {
            setNotice({ ok: false, message: result.message });
            return;
          }
          memberChanged(person.id, `Removed ${name} from ${managed.name}.`);
        },
      },
    ]);
  }

  function edit() {
    if (!managed) return;
    // A send that fails from there leaves no message, and this one would read as its answer.
    setNotice(null);
    router.push({
      pathname: `/g/${active.groupId}/directory/edit-member/${person.id}`,
      params: { group: managed.groupId },
    } as Href);
  }

  const choices = [
    ...(actions.edit ? [{ label: "Edit member", run: edit }] : []),
    ...(actions.remove ? [{ label: "Remove from group", run: remove, destructive: true }] : []),
  ];

  return {
    available: choices.length > 0,
    // A hidden person's page shows their name and photo alone.
    noAccount: noAccount && !person.hidden,
    busy,
    notice,
    open() {
      showActionSheet(
        {
          title: name,
          message: actions.selfNote ?? undefined,
          options: [...choices.map((c) => c.label), "Cancel"],
          cancelButtonIndex: choices.length,
          destructiveButtonIndex: choices.findIndex((c) => "destructive" in c),
        },
        (chosen) => choices[chosen]?.run(),
      );
    },
  };
}

/** The entry's line for its member actions: "No account" where it applies, and the … button. */
export function MemberActionsBar({ menu }: { menu: ReturnType<typeof useMemberMenu> }) {
  const colors = useColors();
  if (!menu.available && !menu.noAccount && !menu.notice) return null;
  return (
    <View style={styles.stack}>
      <Notice notice={menu.notice} />
      {menu.available || menu.noAccount ? (
        <AdaptiveRow style={styles.bar}>
          <Text variant="callout" color={colors.muted} style={adaptiveText}>
            {menu.noAccount ? "No account" : ""}
          </Text>
          {menu.available ? <MemberMenuButton menu={menu} /> : null}
        </AdaptiveRow>
      ) : null}
    </View>
  );
}

function MemberMenuButton({ menu }: { menu: ReturnType<typeof useMemberMenu> }) {
  const colors = useColors();
  const { groups } = useMember();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Member actions"
      accessibilityHint={groups.length > 1 ? "Edit or remove them in this group" : undefined}
      disabled={menu.busy}
      onPress={menu.open}
      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      testID="member-menu"
    >
      <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  bar: { alignItems: "center", justifyContent: "space-between" },
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});

/** A Directory entry's member actions for the group it was opened in; nothing for anyone who can't manage it. */
export function PersonMemberActions({ person, groupId, orgName }: { person: DirectoryPerson; groupId: string | null | undefined; orgName: string }) {
  const { groups } = useMember();
  const menu = useMemberMenu(person, managedGroup(groups, groupId), orgName);
  return <MemberActionsBar menu={menu} />;
}
