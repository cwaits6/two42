import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { BarTitle } from "@/ui/BarTitle";
import { Icon } from "@/ui/Icon";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useMember, useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { leaderCandidates, leadersOf, type Candidate, type LeaderPerson } from "@/shared/groupLeaders";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { showDialog } from "./dialog";
import { useHoldBack } from "./useHoldBack";
import { useSearchColors } from "./useSearchColors";

const ROUTE = "/profile/admin/groups/[id]/leaders";

export const addLeaderHref = (groupId: string, replacing?: string) =>
  ({ pathname: "/profile/admin/groups/[id]/add-leader", params: { id: groupId, ...(replacing ? { replacing } : {}) } }) as Href;

/** A write that threw got no answer, which is a failure to show, never a success. */
const settle = (write: Promise<WriteResult>, action: string) =>
  write.catch((): WriteResult => ({ ok: false, message: failureMessage(action, "network") }));

function PersonLine({
  name,
  detail,
  trailing,
  onLongPress,
  testID,
}: {
  name: string;
  detail?: string;
  trailing: ReactNode;
  onLongPress?: () => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <AdaptiveRow style={styles.row}>
      <Pressable
        accessible
        accessibilityLabel={detail ? `${name}, ${detail}` : name}
        accessibilityHint={onLongPress ? "Touch and hold for more actions" : undefined}
        onLongPress={onLongPress}
        disabled={!onLongPress}
        style={styles.open}
        testID={testID}
      >
        <View style={styles.text}>
          <Text variant="body">{name}</Text>
          {detail ? (
            <Text variant="caption" color={colors.muted}>
              {detail}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {trailing}
    </AdaptiveRow>
  );
}

function Leaders({ groupId }: { groupId: string }) {
  const colors = useColors();
  const styles = useStyles();
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(
    () => backend.groupLeaderRoster(viewer, groupId),
    [groupId],
    ROUTE,
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );

  function remove(person: LeaderPerson) {
    const name = displayName(person);
    showDialog(`Remove ${name} as leader?`, "They stay in the group as a member.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove as leader",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          setNotice(null);
          void settle(backend.removeGroupLeader(viewer, groupId, person.id), "remove them as a leader").then((result) => {
            setBusy(false);
            setNotice(result.ok ? { ok: true, message: `${name} is no longer a leader.` } : { ok: false, message: result.message });
            if (result.ok && person.id === viewer.userId) reloadMember();
            refresh();
          });
        },
      },
    ]);
  }

  function openMenu(person: LeaderPerson) {
    if (busy) return;
    showActionSheet(
      {
        title: displayName(person),
        options: ["Replace", "Remove as leader", "Cancel"],
        destructiveButtonIndex: 1,
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) router.push(addLeaderHref(groupId, person.id));
        if (index === 1) remove(person);
      },
    );
  }

  const roster = state.status === "ready" ? state.data : null;
  const leaders = roster ? leadersOf(roster) : [];
  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Text variant="body" color={colors.subtle}>
        Leaders run the group. A group can have several, each with the same rights.
      </Text>
      <Notice notice={notice} />
      {state.status === "loading" ? <Loading rows={2} label="Loading leaders" /> : null}
      {state.status === "failed" ? <Failed what="this group's leaders" reference={state.reference} onRetry={reload} /> : null}
      {roster ? (
        <>
          {leaders.length === 0 ? (
            <Empty message="This group has no leader yet." />
          ) : (
            <RowGroup>
              {leaders.map((person) => (
                <PersonLine
                  key={person.id}
                  name={displayName(person)}
                  onLongPress={() => openMenu(person)}
                  testID={`leader-${person.id}`}
                  trailing={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`More actions for ${displayName(person)}`}
                      disabled={busy}
                      onPress={() => openMenu(person)}
                      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                      testID={`leader-menu-${person.id}`}
                    >
                      <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
                    </Pressable>
                  }
                />
              ))}
            </RowGroup>
          )}
          <Button label="Add leader" disabled={busy} onPress={() => router.push(addLeaderHref(groupId))} testID="leaders-add" />
        </>
      ) : null}
    </Screen>
  );
}

/** A group's leaders, for a church admin to add, replace and remove without joining it. */
export function GroupLeaders({ groupId }: { groupId: string }) {
  return (
    <AdminOnly>
      <Stack.Screen options={{ title: "Manage leaders" }} />
      <Leaders groupId={groupId} />
    </AdminOnly>
  );
}

function AddLeaderList({ groupId, replacingId }: { groupId: string; replacingId: string | null }) {
  const colors = useColors();
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(() => backend.groupLeaderRoster(viewer, groupId), [groupId], ROUTE);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const sending = useRef(false);
  const searchColors = useSearchColors();
  useHoldBack(busy);

  const roster = state.status === "ready" ? state.data : null;
  const replacing = roster && replacingId ? (roster.people.find((p) => p.id === replacingId) ?? null) : null;
  // The person being replaced may have stopped leading since this opened; picking them would promote then remove them.
  const candidates = roster ? leaderCandidates(roster, query).filter((c) => c.person.id !== replacingId) : [];

  async function add({ person, inGroup }: Candidate) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const added = await settle(backend.addGroupLeader(viewer, groupId, person.id, inGroup), "add them as a leader");
      if (!added.ok) {
        setNotice({ ok: false, message: added.message });
        // They may have joined since this loaded; a fresh roster lets the next Add promote them instead.
        refresh();
        return;
      }
      // Group pages read the signed-in admin's memberships, which this just changed.
      if (person.id === viewer.userId) reloadMember();
      if (replacing) {
        const removed = await settle(backend.removeGroupLeader(viewer, groupId, replacing.id), "remove them as a leader");
        if (!removed.ok) {
          // A failed removal may mean someone else already stepped them down, so claim nothing about their role.
          setNotice({
            ok: false,
            message: `${displayName(person)} is a leader now, but ${displayName(replacing)} couldn't be removed as leader. Check the list of leaders.`,
          });
          refresh();
          return;
        }
        if (replacing.id === viewer.userId) reloadMember();
      }
      router.back();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: replacing ? `Replace ${displayName(replacing)}` : "Add leader",
          ...(Platform.OS === "android" && { headerTitle: BarTitle }),
          gestureEnabled: !busy,
          headerBackVisible: !busy,
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Search people",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          },
        }}
      />
      <Screen>
        <Text variant="body" color={colors.subtle}>
          Choose someone from this group or the church directory.
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading people" /> : null}
        {state.status === "failed" ? <Failed what="this group's leaders" reference={state.reference} onRetry={reload} /> : null}
        {roster ? (
          candidates.length === 0 ? (
            <Empty message={query.trim() ? "No one matches your search." : "Everyone in the directory already leads this group."} />
          ) : (
            <RowGroup>
              {candidates.map((candidate) => (
                <PersonLine
                  key={candidate.person.id}
                  name={displayName(candidate.person)}
                  detail={candidate.inGroup ? "In this group" : "Not in this group yet"}
                  testID={`candidate-${candidate.person.id}`}
                  trailing={
                    <Button
                      kind="secondary"
                      label="Add"
                      accessibilityLabel={`Make ${displayName(candidate.person)} a leader`}
                      disabled={busy}
                      onPress={() => void add(candidate)}
                      testID={`candidate-add-${candidate.person.id}`}
                    />
                  }
                />
              ))}
            </RowGroup>
          )
        ) : null}
      </Screen>
    </>
  );
}

/** Everyone who could lead the group, its own members first; `replacingId` steps the named leader down after. */
export function AddLeader({ groupId, replacingId }: { groupId: string; replacingId: string | null }) {
  return (
    <AdminOnly>
      <AddLeaderList groupId={groupId} replacingId={replacingId} />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET + 8,
      alignItems: "center",
      gap: space.sm,
      paddingLeft: space.lg,
      paddingRight: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    open: { ...adaptiveText, minHeight: MIN_TARGET, justifyContent: "center", paddingVertical: space.md },
    text: { gap: 2 },
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
  }),
);
