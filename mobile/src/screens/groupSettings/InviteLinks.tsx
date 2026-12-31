import { Redirect, Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Alert, Platform, Share, StyleSheet, View } from "react-native";

import type { InviteLink } from "@/data/peopleBackend";
import { managesMembers } from "@/data/peopleBackend";
import { logWarn } from "@/log";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { ASK_FIRST_HELP, ASK_FIRST_LABEL, ASK_FIRST_TAG, INVITE_STATUS_LABELS } from "@/shared/invites";
import { EMPTY_TEXT } from "@/shared/inviteLinksCopy";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { SwitchRow } from "@/ui/SwitchRow";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { inviteMeta, linkFor, splitInvites } from "./inviteRows";
import { Notice, type NoticeMessage } from "./Notice";
import { inviteAdded } from "./peopleChanges";
import { Tag } from "./Tag";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

const ROUTE = "/g/[groupId]/settings/invites";

/** The group's invite links: share an active one through the share sheet, revoke it, or add one. */
export function InviteLinks() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const allowed = managesMembers(group);
  const { state, reload, refresh, refreshing, updateData } = useLoad(
    () => backend.inviteLinks(viewer, group.groupId),
    [group.groupId],
    ROUTE,
  );
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [changing, setChanging] = useState<string | null>(null);

  // A link added in the form shows its notice here once the form closes, and the list reads again.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const added = inviteAdded.take();
      if (added) setNotice({ ok: true, message: added });
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  async function share(invite: InviteLink) {
    const url = linkFor(invite);
    try {
      await Share.share(Platform.OS === "ios" ? { url } : { message: url });
    } catch (error) {
      // Never the link: it is the invite.
      logWarn("Invite link share failed", error, { route: ROUTE, step: "share" });
      setNotice({ ok: false, message: "Couldn't share the link. Try again." });
    }
  }

  async function changeAskFirst(invite: InviteLink, askFirst: boolean) {
    setChanging(invite.id);
    setNotice(null);
    const result = await backend
      .setInviteAskFirst(group.groupId, invite.id, askFirst)
      .catch(() => ({ ok: false as const, message: "Couldn't change the link. Try again." }));
    setChanging(null);
    if (result.ok) {
      updateData((held) => held.map((i) => (i.id === invite.id ? { ...i, requires_approval: askFirst } : i)));
      setNotice({ ok: true, message: "Link updated." });
    } else {
      setNotice({ ok: false, message: result.message });
      refresh();
    }
  }

  function revoke(invite: InviteLink) {
    Alert.alert(
      "Revoke this link?",
      "Anyone who has it can no longer use it. Account setup links people got from it and haven't used yet stop working too.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Revoke link",
          style: "destructive",
          onPress: async () => {
            setRevoking(invite.id);
            setNotice(null);
            const result = await backend
              .revokeInviteLink(invite.id)
              .catch(() => ({ ok: false as const, message: "Couldn't revoke the link. Try again." }));
            setRevoking(null);
            if (result.ok) {
              updateData((held) => held.map((i) => (i.id === invite.id ? { ...i, revoked_at: result.revokedAt } : i)));
              setNotice({ ok: true, message: "Link revoked." });
            } else {
              // A failure can come after the revoke itself was saved, so the list reads again.
              setNotice({ ok: false, message: result.message });
            }
            refresh();
          },
        },
      ],
    );
  }

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const invites = state.status === "ready" ? state.data : null;
  const { active, past } = splitInvites(invites ?? [], new Date());
  const add = () => router.push(`/g/${group.groupId}/group/settings/invite-add` as Href);
  return (
    <>
      <Stack.Screen options={{ title: "Invite links" }} />
      {Platform.OS === "android" ? (
        <AddFab label="Add link" onPress={add} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add link" onPress={add} />
        </Stack.Toolbar>
      )}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          {group.name}
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading rows={2} label="Loading invite links" /> : null}
        {state.status === "failed" ? <Failed what="the invite links" reference={state.reference} onRetry={reload} /> : null}
        {invites && invites.length === 0 ? <Empty message={EMPTY_TEXT} action={{ label: "Add link", onPress: add }} /> : null}
        {invites && invites.length > 0 ? (
          <>
            <Text variant="heading">Active links</Text>
            {active.length === 0 ? (
              <Text variant="body" color={colors.muted}>
                No active links.
              </Text>
            ) : null}
            {active.map((invite) => (
              <Card key={invite.id} testID={`invite-${invite.id}`}>
                <View style={styles.text}>
                  {invite.requires_approval ? <Tag label={ASK_FIRST_TAG} icon="shield" testID={`invite-asks-${invite.id}`} /> : null}
                  <Text variant="body" selectable>
                    {linkFor(invite)}
                  </Text>
                  <Text variant="callout" color={colors.muted}>
                    {inviteMeta(invite, viewer.timeZone)}
                  </Text>
                </View>
                <View style={styles.setting}>
                  <SwitchRow
                    label={ASK_FIRST_LABEL}
                    detail={ASK_FIRST_HELP}
                    value={invite.requires_approval}
                    onChange={(on) => void changeAskFirst(invite, on)}
                    disabled={changing !== null}
                    testID={`invite-ask-first-${invite.id}`}
                  />
                </View>
                <AdaptiveRow style={styles.actions}>
                  <Button
                    label="Share link"
                    accessibilityLabel={`Share the ${group.name} invite link`}
                    onPress={() => void share(invite)}
                    style={adaptiveText}
                    testID={`invite-share-${invite.id}`}
                  />
                  <Button
                    kind="secondary"
                    label="Revoke link"
                    busy={revoking === invite.id}
                    disabled={revoking !== null}
                    onPress={() => revoke(invite)}
                    style={adaptiveText}
                    testID={`invite-revoke-${invite.id}`}
                  />
                </AdaptiveRow>
              </Card>
            ))}
            {past.length > 0 ? (
              <>
                <Text variant="heading">Past links</Text>
                {past.map(({ invite, status }) => (
                  <Card key={invite.id}>
                    <View style={styles.text}>
                      <Text variant="bodyStrong">{INVITE_STATUS_LABELS[status]}</Text>
                      {invite.requires_approval ? <Tag label={ASK_FIRST_TAG} icon="shield" /> : null}
                      <Text variant="body" color={colors.muted} selectable>
                        {linkFor(invite)}
                      </Text>
                      <Text variant="callout" color={colors.muted}>
                        {inviteMeta(invite, viewer.timeZone)}
                      </Text>
                    </View>
                  </Card>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  text: { gap: space.xs },
  setting: { marginTop: space.md },
  actions: { gap: space.sm, marginTop: space.md },
});
