import { Redirect, Stack, useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { GroupPrivacy } from "@/data/groupSettingsBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { helperSentenceText, JOIN_POLICY_OPTIONS, PRIVATE_POLICY_HELPER, privacyHelper, type HelperSentence, type JoinPolicy } from "@/shared/joining";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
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
  const colors = useColors();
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
  const { state, reload } = useLoad(
    () => (allowed ? backend.groupPrivacy(viewer, group.groupId) : Promise.resolve(null)),
    [group.groupId, allowed],
    ROUTE,
  );
  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  if (state.status === "ready" && state.data) return <PrivacyControls initial={state.data} />;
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

function PrivacyControls({ initial }: { initial: GroupPrivacy }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const [isPrivate, setIsPrivate] = useState(initial.isPrivate);
  const [savingPrivate, setSavingPrivate] = useState(false);
  const latestPrivate = useRef(0);
  const [policy, setPolicy] = useState<JoinPolicy>(initial.policy);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const invites = () => router.push(`/g/${group.groupId}/group/settings/invites` as Href);

  async function togglePrivate(next: boolean) {
    const previous = isPrivate;
    const request = ++latestPrivate.current;
    setIsPrivate(next);
    setSavingPrivate(true);
    setNotice(null);
    const result = await backend
      .setGroupPrivate(viewer, group.groupId, next)
      .catch(() => ({ ok: false as const, message: "Couldn't save the setting. Try again." }));
    if (request !== latestPrivate.current) return;
    setSavingPrivate(false);
    if (!result.ok) {
      setIsPrivate(previous);
      setNotice({ ok: false, message: result.message });
      return;
    }
    setNotice({ ok: true, message: next ? "Group is now private." : "Group can be found again." });
  }

  async function changePolicy(next: JoinPolicy) {
    if (next === policy) return;
    const previous = policy;
    setPolicy(next);
    setSavingPolicy(true);
    setNotice(null);
    const result = await backend
      .setJoinPolicy(viewer, group.groupId, next)
      .catch(() => ({ ok: false as const, message: "Couldn't save how people join. Try again." }));
    setSavingPolicy(false);
    if (!result.ok) {
      setPolicy(previous);
      setNotice({ ok: false, message: result.message });
      return;
    }
    setNotice({ ok: true, message: "How people join saved." });
  }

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
          <SwitchRow label="Private group" value={isPrivate} disabled={savingPrivate} onChange={(next) => void togglePrivate(next)} />
          <Helper sentence={privacyHelper(initial.discoveryOn)} onInvites={invites} />
        </Card>
        <ChoiceRows
          title="How people join"
          options={JOIN_POLICY_OPTIONS}
          value={policy}
          disabled={isPrivate || savingPolicy}
          onChange={(next) => void changePolicy(next)}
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
