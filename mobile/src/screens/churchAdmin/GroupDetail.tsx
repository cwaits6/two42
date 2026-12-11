import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { groupSwitch } from "@/member/groupSwitch";
import { useMember, useViewer } from "@/member/MemberContext";
import { activeGroup, backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { memberHref } from "./MemberDetail";
import {  } from "@/ui/Icon";

export const GROUP_ROUTE = "/profile/admin/groups/[id]";

export const groupHref = (id: string) => `/profile/admin/groups/${id}` as Href;
export const leadersHref = (id: string) => `/profile/admin/groups/${id}/leaders` as Href;

export const NOT_IN_GROUP = "You're not in this group, so its calendar, lessons and other pages stay with its members.";

/**
 * What a church admin sees of a group: its people, leaders first, and Manage leaders. The group's
 * own pages are for its members, so a church admin in it opens them as any member does.
 */
export function GroupDetail({ groupId, reread = 0 }: { groupId: string; reread?: number }) {
  const viewer = useViewer();
  const { groups } = useMember();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(() => backend.churchGroup(viewer, groupId), [groupId, reread], GROUP_ROUTE);
  // Manage leaders is a page above this one; its changes show once this is back in front.
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  // A second tap before the first switch finishes would run the dismiss and back again.
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );

  if (state.status === "loading") return <Loading rows={3} label="Loading this group" />;
  if (state.status === "failed") return <Failed what="this group" reference={state.reference} onRetry={reload} />;
  const group = state.data;
  if (!group) return <Empty message="This group is no longer in your church." />;
  const isMember = groups.some((g) => g.groupId === group.id);

  async function openGroup() {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      await activeGroup.select(groupId);
      await activeGroup.showAll(false);
      // The group screen under the profile sheet opens the choice once the sheet has closed.
      groupSwitch.choose(groupId);
      router.dismissAll();
      router.back();
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.stack}>
      <View style={styles.text}>
        <Text variant="title" accessibilityRole="header">
          {group.name}
        </Text>
        {group.description ? (
          <Text variant="body" color={colors.subtle}>
            {group.description}
          </Text>
        ) : null}
      </View>
      {isMember ? (
        <Button label="Open group" busy={busy} onPress={() => void openGroup()} testID="admin-group-open" />
      ) : (
        <Text variant="body" color={colors.subtle}>
          {NOT_IN_GROUP}
        </Text>
      )}
      <RowGroup>
        <Row icon="leaders" label="Manage leaders" onPress={() => router.push(leadersHref(group.id))} testID="admin-group-leaders" />
      </RowGroup>
      {group.people.length === 0 ? (
        <Empty message="No members yet." />
      ) : (
        <RowGroup>
          {group.people.map((person) => (
            <Row
              key={person.id}
              label={person.name}
              detail={person.leader ? "Leader" : null}
              onPress={() => router.push(memberHref(person.id))}
              testID={`admin-group-person-${person.id}`}
            />
          ))}
        </RowGroup>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  text: { gap: space.xs },
});
