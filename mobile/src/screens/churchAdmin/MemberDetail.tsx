import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { UserRole } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { ROLE_LABELS, roleLockReason } from "@/shared/memberRoles";
import { STATUS_LABELS } from "@/shared/memberRows";
import { displayName } from "@/shared/names";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { deleteMemberHref } from "./DeleteAccountReview";
import { chooseRole, confirmRoleChange } from "./memberActions";

export const MEMBER_ROUTE = "/profile/admin/members/[id]";

export const memberHref = (id: string) => `/profile/admin/members/${id}` as Href;
export const editMemberHref = (id: string) => `/profile/admin/members/edit/${id}` as Href;

/**
 * One person as a church admin sees them: their role, changed only after the web's question, a
 * person waiting for approval approved by choosing one, and Edit member. `reread` reads again when it changes.
 */
export function MemberDetail({ memberId, onChanged, reread = 0 }: { memberId: string; onChanged?: () => void; reread?: number }) {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(() => backend.churchMember(viewer, memberId), [memberId, reread], MEMBER_ROUTE);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  // Edit member saves on its own page, which this one is beneath.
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

  if (state.status === "loading") return <Loading rows={2} label="Loading this member" />;
  if (state.status === "failed") return <Failed what="this member" reference={state.reference} onRetry={reload} />;
  const member = state.data;
  if (!member) return <Empty message="This member is no longer in your church." />;
  const name = displayName(member.profile);
  const lockReason = roleLockReason(member.profile.id, viewer.userId, member.adminCount);
  const status = member.role === "pending" ? STATUS_LABELS.pending : member.hasLogin ? null : STATUS_LABELS.noAccount;

  function change(to: UserRole) {
    if (!member) return;
    confirmRoleChange({ name, role: member.role }, to, async () => {
      setBusy(true);
      setNotice(null);
      try {
        return await backend.setChurchRole(viewer, memberId, to);
      } finally {
        setBusy(false);
      }
    }, (result: WriteResult) => {
      setNotice(result.ok ? { ok: true, message: "Role changed." } : { ok: false, message: result.message });
      if (result.ok || result.changed) {
        refresh();
        onChanged?.();
      }
    });
  }

  return (
    <View style={styles.stack}>
      <View style={styles.text}>
        <Text variant="title" accessibilityRole="header">
          {name}
        </Text>
        {member.email ? (
          <Text variant="body" color={colors.muted} selectable>
            {member.email}
          </Text>
        ) : null}
        {status ? (
          <Text variant="callout" color={colors.muted}>
            {status}
          </Text>
        ) : null}
      </View>
      <Notice notice={notice} />
      {member.hasLogin ? (
        <>
          <RowGroup>
            <Row
              label="Role"
              detail={member.role === "pending" ? "Choose a role" : ROLE_LABELS[member.role]}
              disabled={lockReason !== null || busy}
              onPress={() => chooseRole(name, member.role, change)}
              testID="member-role"
            />
          </RowGroup>
          {lockReason ? (
            <Text variant="callout" color={colors.muted}>
              {lockReason}
            </Text>
          ) : null}
          {member.role !== "pending" && member.profile.id !== viewer.userId ? (
            <Button
              kind="danger"
              label="Move to pending"
              disabled={busy}
              onPress={() => change("pending")}
              testID="member-pending"
            />
          ) : null}
        </>
      ) : (
        <Card>
          <Text variant="bodyStrong">{STATUS_LABELS.noAccount}</Text>
          <Text variant="body" color={colors.muted}>
            A leader added this member. They cannot sign in, so they have no church role here.
          </Text>
          <RowGroup>
            <Row
              icon="personAdd"
              label="Invite to two42 or link an account"
              detail="On the web"
              onPress={() => void openWeb(`/admin/members/${memberId}`).then(() => refresh())}
            />
          </RowGroup>
        </Card>
      )}
      <Button kind="secondary" label="Edit member" onPress={() => router.push(editMemberHref(memberId))} testID="member-edit" />
      {member.profile.id !== viewer.userId ? (
        <Button
          kind="danger"
          label={member.hasLogin ? "Delete account" : "Delete member"}
          onPress={() => router.push(deleteMemberHref(memberId, !member.hasLogin))}
          testID="member-delete"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  text: { gap: space.xs },
});
