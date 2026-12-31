import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import type { DirectoryPerson } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { addCandidates, noCandidatesMessage } from "./addCandidates";
import { managedGroup } from "./MemberMenu";
import { Notice, type NoticeMessage } from "./Notice";
import { memberAdded, rosterChanged } from "./peopleChanges";

/** Add member: the people the directory shows the viewer who aren't in the group, and a member without an account. */
export function AddMember() {
  const colors = useColors();
  const searchColors = useSearchColors();
  const { group: groupId } = useLocalSearchParams<{ group?: string }>();
  const { viewer, group: active } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const group = managedGroup(groups, groupId);
  const { state, reload, refresh, refreshing, updateData } = useLoad(
    async () => {
      if (!group) return null;
      const [admin, directory] = await Promise.all([
        backend.memberAdmin(viewer, group.groupId),
        backend.directory(viewer, groups.map((g) => g.groupId)),
      ]);
      return { admin, people: directory.people };
    },
    [group?.groupId],
    "/g/[groupId]/directory",
  );
  const [query, setQuery] = useState("");
  // Beside a name in large text the button leaves too little of a small phone's width for the name.
  const addBelow = useStacked() && Platform.OS === "android";
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  // A member added without an account says so here once that form closes, and the list reads again.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const message = memberAdded.take();
      if (message) setNotice({ ok: true, message });
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  async function add(person: DirectoryPerson) {
    if (!group || busyId) return;
    setBusyId(person.id);
    setNotice(null);
    const result = await backend
      .addGroupMember(viewer, group.groupId, person.id)
      .catch(() => ({ ok: false as const, message: failureMessage("add this member", "network") }));
    setBusyId(null);
    if (!result.ok) {
      setNotice({ ok: false, message: result.message });
      return;
    }
    // Held in the loaded list, so the next read decides whether they are still in the group.
    updateData((held) =>
      held ? { ...held, admin: { ...held.admin, memberships: [...held.admin.memberships, { id: "", profileId: person.id, role: "member" }] } } : held,
    );
    setNotice({ ok: true, message: `Added ${displayName(person)}.` });
    rosterChanged();
  }

  const loaded = state.status === "ready" ? state.data : null;
  const inGroup = new Set(loaded?.admin.memberships.map((m) => m.profileId) ?? []);
  const noAccount = new Set(loaded?.admin.noAccount ?? []);
  const candidates = loaded ? addCandidates(loaded.people, inGroup, query) : [];

  return (
    <>
      <Stack.Screen options={{ title: "Add member" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {group ? (
        <Stack.SearchBar
          {...searchColors}
          placeholder="Search people to add"
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery("")}
        />
      ) : null}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {!group ? <Empty message="You can't add members to this group." /> : null}
        {group ? (
          <View style={styles.stack}>
            <Button
              kind="secondary"
              label="Add member without an account"
              onPress={() =>
                router.push({ pathname: `/g/${active.groupId}/directory/add-without-account`, params: { group: group.groupId } } as Href)
              }
              testID="add-without-account"
            />
            <Text variant="callout" color={colors.muted}>
              For someone who does not use two42.
            </Text>
          </View>
        ) : null}
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading people to add" /> : null}
        {state.status === "failed" ? <Failed what="people to add" reference={state.reference} onRetry={reload} /> : null}
        {group && loaded && candidates.length === 0 ? <Empty message={noCandidatesMessage(query, group.name)} /> : null}
        {group && candidates.length > 0 ? (
          <RowGroup>
            {candidates.map((person) => {
              const name = displayName(person);
              const button = (
                <AdaptiveRow style={styles.trailing}>
                  <Button
                    kind="secondary"
                    label="Add"
                    accessibilityLabel={`Add ${name} to ${group.name}`}
                    busy={busyId === person.id}
                    disabled={busyId !== null}
                    onPress={() => void add(person)}
                    style={adaptiveText}
                    testID={`add-${person.id}`}
                  />
                </AdaptiveRow>
              );
              return (
                <Row
                  key={person.id}
                  label={name}
                  detail={noAccount.has(person.id) ? "No account" : null}
                  leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                  below={addBelow ? button : null}
                  trailing={addBelow ? null : button}
                />
              );
            })}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.xs },
  trailing: { flexShrink: 0 },
});
