import { Redirect, Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { GroupPrivacy } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { readOrder, useSettingSave, type ReadOrder } from "@/screens/churchAdmin/useSettingSave";
import { backend } from "@/services";
import { helperSentenceText, JOIN_POLICY_OPTIONS, PRIVATE_POLICY_HELPER, privacyHelper, type HelperSentence, type JoinPolicy } from "@/shared/joining";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./ChoiceRows";
import { Notice, type NoticeMessage } from "./Notice";
import { opensSection } from "./sections";

const ROUTE = "/g/[groupId]/settings/privacy";

/** The sentence as plain text, and Invite links as a button when it names them. */
function Helper({ sentence, onInvites }: { sentence: HelperSentence; onInvites: () => void }) {
  return (
    <View style={styles.helper}>
      <Text variant="callout" color={colors.muted}>{helperSentenceText(sentence)}</Text>
      {sentence.link ? <Button kind="secondary" label="Invite links" onPress={onInvites} /> : null}
    </View>
  );
}

/** Privacy and joining: each control saves as it changes, as on the web. */
export function Privacy() {
  const { viewer, group } = useGroup();
  const allowed = opensSection(group, "leader");
  const { state, reload, reread } = useKeptLoad(
    "groupPrivacy",
    async () => {
      const seq = readOrder.next();
      const privacy = allowed ? await backend.groupPrivacy(viewer, group.groupId) : null;
      return privacy && { seq, privacy };
    },
    [group.groupId, allowed],
    ROUTE,
  );
  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  if (state.status === "ready" && state.data) {
    const { seq, privacy } = state.data;
    return <PrivacyControls saved={privacy} reads={{ seq, started: readOrder.started, again: reread }} />;
  }
  return (
    <>
      <Stack.Screen options={{ title: "Privacy and joining" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading the privacy settings" /> : null}
        {/* Never guessed controls: a leader who sees "not private" for a private group may save on top of it. */}
        {state.status === "failed" ? <Failed what="this group's privacy settings" reference={state.reference} onRetry={reload} /> : null}
      </Screen>
    </>
  );
}

function PrivacyControls({ saved, reads }: { saved: GroupPrivacy; reads: ReadOrder }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const invites = () => router.push(`/g/${group.groupId}/group/settings/invites` as Href);
  const onRefused = (message: string) => setNotice({ ok: false, message });

  const {
    value: isPrivate,
    saving: savingPrivate,
    save: savePrivate,
  } = useSettingSave(saved.isPrivate, {
    write: (next) => backend.setGroupPrivate(viewer, group.groupId, next),
    saved: (next) => (next ? "Group is now private." : "Group can be found again."),
    action: "save the setting",
    onNotice: setNotice,
    onRefused,
    reads,
  });
  const {
    value: policy,
    saving: savingPolicy,
    save: savePolicy,
  } = useSettingSave<JoinPolicy>(saved.policy, {
    write: (next) => backend.setJoinPolicy(viewer, group.groupId, next),
    saved: () => "How people join saved.",
    action: "save how people join",
    onNotice: setNotice,
    onRefused,
    reads,
  });

  const policyOption = JOIN_POLICY_OPTIONS.find((o) => o.value === policy);
  return (
    <>
      <Stack.Screen options={{ title: "Privacy and joining" }} />
      <Screen>
        <Text variant="callout" color={colors.muted}>
          {group.name}
        </Text>
        <Notice notice={notice} />
        <Card style={styles.card}>
          <SwitchRow label="Private group" value={isPrivate} disabled={savingPrivate} onChange={(next) => void savePrivate(next)} />
          <Helper sentence={privacyHelper(saved.discoveryOn)} onInvites={invites} />
        </Card>
        <ChoiceRows
          title="How people join"
          options={JOIN_POLICY_OPTIONS}
          value={policy}
          disabled={isPrivate || savingPolicy}
          onChange={(next) => void savePolicy(next)}
          testID="join-policy"
        />
        {isPrivate ? (
          <Helper sentence={PRIVATE_POLICY_HELPER} onInvites={invites} />
        ) : (
          <Text variant="callout" color={colors.muted}>
            {policyOption?.description}
          </Text>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  helper: { gap: space.sm },
});
