import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";

import { useMember, useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import type { CreationAction } from "@/shared/groupCreation";
import { colorOrDefault, groupInitials } from "@/shared/groups";
import { discoveryRowSubtitle, joinRowState, type DiscoverableGroup } from "@/shared/joining";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText, stacksAt } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { groupNotice, type Notice } from "./groupNotice";
import { joinAction, joinedMessage, joinedRow } from "./joinAction";

const ROUTE = "/find-a-group";
/** Just over a long word of a group's name at the default text size. On Android the button goes under a name with less room than this. */
const NAME_MIN = 100;

function GroupRow({
  row,
  busy,
  disabled,
  onJoin,
}: {
  row: DiscoverableGroup;
  busy: boolean;
  disabled: boolean;
  onJoin: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  const action = joinAction(joinRowState(row));
  return (
    <View style={styles.row} testID={`find-group-${row.id}`}>
      <AdaptiveRow style={styles.main} wrap>
        <View style={[styles.tile, { backgroundColor: colorOrDefault(row.color) }]}>
          <Text variant="eyebrow" color={colors.white} maxFontSizeMultiplier={1.2}>
            {groupInitials(row.name)}
          </Text>
        </View>
        <View style={[styles.text, Platform.OS === "android" && !stacksAt(fontScale) && { flexBasis: NAME_MIN * fontScale }]}>
          <Text variant="bodyStrong">{row.name}</Text>
          <Text variant="caption" color={colors.muted}>
            {discoveryRowSubtitle(row)}
          </Text>
        </View>
        {action.kind === "button" ? (
          <Button
            kind={action.primary ? "primary" : "secondary"}
            label={action.label}
            accessibilityLabel={`${action.label}, ${row.name}`}
            busy={busy}
            disabled={disabled}
            onPress={onJoin}
            testID={`join-${row.id}`}
          />
        ) : (
          <Text variant="callout" color={colors.muted}>
            {action.text}
          </Text>
        )}
      </AdaptiveRow>
    </View>
  );
}

/**
 * The groups the member may find, each with their standing in it or the button that changes it, and
 * the church's Add a group or Request a group button, and the member's own requests still waiting.
 * `addHref` gives the form's route in the stack
 * this list is shown in; `closable` adds Done for the list that opens as its own sheet.
 */
export function FindAGroup({
  addHref,
  closable = false,
}: {
  addHref: (kind: CreationAction["kind"]) => Href;
  closable?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const viewer = useViewer();
  const { reload: reloadMemberships } = useMember();
  const router = useRouter();
  const { state, reload, refresh, refreshing, updateData } = useLoad(() => backend.findAGroup(viewer), [viewer.userId], ROUTE);
  const [joining, setJoining] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  // The form closes back to this list, which then shows the request or group it made.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) {
        const left = groupNotice.take();
        if (left) setNotice(left);
        refresh();
      }
      seen.current = true;
    }, [refresh]),
  );

  useReadOutOnAndroid(notice?.text ?? null, notice);

  async function join(row: DiscoverableGroup) {
    setJoining(row.id);
    setNotice(null);
    const result = await backend.joinGroup(row.id);
    if (!result.ok) {
      setJoining(null);
      setNotice({ text: result.message, failed: true });
      return;
    }
    // The row shows its new standing before its button comes back, even if the read below fails.
    updateData((found) => ({ ...found, groups: found.groups.map((g) => (g.id === row.id ? joinedRow(g, result.outcome) : g)) }));
    setJoining(null);
    setNotice({ text: joinedMessage(result.outcome, row.name), failed: false });
    refresh();
    // Switch group and the tabs read the member's groups, so a group joined here is in them at once.
    if (result.outcome === "joined") reloadMemberships();
  }

  const found = state.status === "ready" ? state.data : null;

  return (
    <>
      <Stack.Screen options={{ title: "Find a group" }} />
      {closable ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
            Done
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading label="Loading the groups" /> : null}
        {state.status === "failed" ? <Failed what="groups to join" reference={state.reference} onRetry={reload} /> : null}
        {found ? (
          <>
            {found.creation || found.pendingRequests.length > 0 ? (
              <View style={styles.creation}>
                {found.creation ? (
                  <Button
                    kind="secondary"
                    label={found.creation.label}
                    onPress={() => router.push(addHref(found.creation!.kind))}
                    testID="add-or-request-group"
                  />
                ) : null}
                {found.pendingRequests.map((request) => (
                  <Text key={request.id} variant="callout" color={colors.muted}>
                    {`Waiting for approval: ${request.name}`}
                  </Text>
                ))}
              </View>
            ) : null}
            {notice ? (
              <Text
                variant="callout"
                color={notice.failed ? colors.danger : colors.success}
                accessibilityRole={notice.failed ? "alert" : undefined}
                accessibilityLiveRegion={Platform.OS === "android" ? undefined : "polite"}
                testID="find-group-notice"
              >
                {notice.text}
              </Text>
            ) : null}
            {!found.discoveryOn ? (
              <Text variant="callout" color={colors.muted}>
                {`${viewer.churchName ?? "Your church"} does not list other groups here. To join one, ask its leader to add you.`}
              </Text>
            ) : found.groups.length === 0 ? (
              <Empty message="No groups are open to join yet." />
            ) : (
              <RowGroup>
                {found.groups.map((row) => (
                  <GroupRow
                    key={row.id}
                    row={row}
                    busy={joining === row.id}
                    disabled={joining !== null}
                    onJoin={() => void join(row)}
                  />
                ))}
              </RowGroup>
            )}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    creation: { gap: space.sm },
    row: {
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    main: { gap: space.md },
    text: { ...adaptiveText, gap: 2 },
    tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  }),
);
