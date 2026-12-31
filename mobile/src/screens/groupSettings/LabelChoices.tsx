import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { bulkLabelState } from "@/shared/rosterFilter";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { CheckRow } from "@/ui/CheckRow";
import { RowGroup } from "@/ui/Row";
import { Empty, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { LabelDot } from "./LabelDot";
import { CANT_LABEL } from "./LabelMembers";
import { chosenIn, labelIndex, labelRefusal, labelSaves, labelSaving, labelSelection } from "./labelSelection";
import { managedGroup } from "./MemberMenu";
import { Notice, type NoticeMessage } from "./Notice";
import { rosterChanged, rosterChanges } from "./peopleChanges";

/** The group's labels for the people chosen on Label members. A tap saves at once: it applies the label to all of them, or removes it when all have it. */
export function LabelChoices() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ group?: string }>();
  const { viewer } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const groupId = managedGroup(groups, params.group)?.groupId ?? null;
  const { state, reload, refresh, refreshing } = useLoad(
    async () => {
      // Taken before the read starts, so a save that ends during it leaves the read stale.
      const saves = labelSaves.get();
      return groupId ? { ...(await backend.memberAdmin(viewer, groupId)), saves } : null;
    },
    [groupId],
    "/g/[groupId]/directory",
  );
  const selection = useStore(labelSelection);
  const saving = useStore(labelSaving);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  useEffect(() => rosterChanges.subscribe(refresh), [refresh]);

  const admin = state.status === "ready" ? state.data : null;
  // A tap before the last save is read back would act on what the people had before it.
  const saves = useStore(labelSaves);
  const stale = admin !== null && admin.saves !== saves;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const chosen = chosenIn(selection, groupId, admin?.memberships ?? []);
  const index = labelIndex(admin?.applied ?? {});
  // Another leader can delete the last label while this is open.
  const none = admin?.labels.length === 0;
  useEffect(() => {
    if (none) router.back();
    // Once, when the labels run out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [none]);

  async function toggle(labelId: string) {
    if (!groupId || !admin || admin.saves !== labelSaves.get() || labelSaving.get()) return;
    const on = bulkLabelState(chosen, labelId, index) !== "all";
    const memberships = admin.memberships.filter((m) => chosen.has(m.profileId)).map((m) => m.id);
    labelSaving.set(true);
    setNotice(null);
    const result = await backend
      .labelMembers(viewer, groupId, memberships, labelId, on)
      .catch(() => ({ ok: false as const, message: on ? "Could not apply the label." : "Could not remove the label." }));
    labelSaving.set(false);
    labelSaves.set(labelSaves.get() + 1);
    if (!result.ok) {
      const refused = { ok: false, message: result.message };
      if (mounted.current) setNotice(refused);
      else labelRefusal.set(labelSelection.get().groupId ? { on: "label-members", groupId, notice: refused } : { on: "directory", notice: refused });
    }
    // Also after a failure: part of it may have landed, or someone chosen may have left the group.
    rosterChanged();
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.content, Platform.OS === "android" && { paddingBottom: space.lg + insets.bottom }]}>
      <Text variant="title">Labels</Text>
      <Notice notice={notice} />
      {!groupId ? <Empty message={CANT_LABEL} /> : null}
      {state.status === "loading" ? <Loading rows={1} label="Loading labels" /> : null}
      {state.status === "failed" ? (
        <Empty message="Could not load teams and labels." action={{ label: "Try again", onPress: reload }} />
      ) : null}
      {stale && !saving && !refreshing ? (
        <Empty message="Could not load teams and labels." action={{ label: "Try again", onPress: refresh }} />
      ) : null}
      {admin && admin.labels.length > 0 ? (
        <RowGroup>
          {admin.labels.map((label) => {
            const held = bulkLabelState(chosen, label.id, index);
            return (
              <CheckRow
                key={label.id}
                label={label.name}
                leading={<LabelDot color={label.color} />}
                trailing={held === "some" ? "Some" : null}
                checked={held === "some" ? "mixed" : held === "all"}
                disabled={saving || refreshing || stale || chosen.size === 0}
                onToggle={() => void toggle(label.id)}
                testID={`label-choice-${label.name}`}
              />
            );
          })}
        </RowGroup>
      ) : null}
      <Button label="Done" onPress={() => router.back()} testID="label-choices-done" />
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  }),
);
