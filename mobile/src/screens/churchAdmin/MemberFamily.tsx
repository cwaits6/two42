import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";

import type { FamilyWrite } from "@/data/familyBackend";
import { FamilyPerson } from "@/screens/family/FamilyPerson";
import { familyChanged } from "@/screens/family/familyChanges";
import { useFamilyRows } from "@/screens/family/useFamilyRows";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import {
  ACCEPT_FAILED,
  ADD_FAMILY,
  answerName,
  CANCEL_REQUEST,
  DECLINE_FAILED,
  declineForBody,
  declineTitle,
  FAMILY_ADMIN_HELP,
  FAMILY_EMPTY,
  FAMILY_HEADING,
  familyLabel,
  gotLineFor,
  REMOVE_LINK_TITLE,
  removeLinkBody,
  REQUEST_ACCEPTED,
  REQUEST_DECLINED,
  waitingLine,
  type FamilyRow,
} from "@/shared/familyLinks";
import { displayName, type NameParts } from "@/shared/names";
import { colors } from "@/theme/tokens";
import { adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/**
 * A member's family in Edit member, each action saving at once, apart from the
 * form's own save. For a member without an account the church admin also adds,
 * answers and cancels, which `canAct` allows.
 */
export function MemberFamily({ member, canAct }: { member: NameParts & { id: string }; canAct: boolean }) {
  const router = useRouter();
  const { state, reload, rows, busy, act } = useFamilyRows(() => backend.memberFamily(member.id), member.id);
  const [answering, setAnswering] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const disabled = busy || answering;

  async function answer(row: FamilyRow, accept: boolean) {
    if (disabled) return;
    setAnswering(true);
    setNotice(null);
    let result: FamilyWrite;
    try {
      result = await (accept ? backend.acceptFamily(row.id) : backend.declineFamily(row.id));
    } catch {
      result = { ok: false };
    }
    setAnswering(false);
    if (result.ok) setNotice({ ok: true, message: accept ? REQUEST_ACCEPTED : REQUEST_DECLINED });
    else setNotice({ ok: false, message: accept ? ACCEPT_FAILED : DECLINE_FAILED });
    familyChanged();
  }

  const decline = (row: FamilyRow) =>
    Alert.alert(declineTitle(row), declineForBody(row, member), [
      { text: "Cancel", style: "cancel" },
      { text: "Decline request", style: "destructive", onPress: () => void answer(row, false) },
    ]);
  const remove = (row: FamilyRow) =>
    Alert.alert(REMOVE_LINK_TITLE, removeLinkBody(member, row), [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void act(() => backend.removeFamily(row.id)) },
    ]);

  return (
    <Card testID="member-family">
      <Text variant="heading" accessibilityRole="header">
        {FAMILY_HEADING}
      </Text>
      {canAct ? (
        <Text variant="callout" color={colors.muted}>
          {FAMILY_ADMIN_HELP}
        </Text>
      ) : null}
      <Notice notice={notice} />
      {state.status === "loading" ? <Loading rows={1} label="Loading their family" /> : null}
      {state.status === "failed" ? <Failed what="the family links" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && state.data.length === 0 ? <Text variant="body">{FAMILY_EMPTY}</Text> : null}
      {rows?.got.map((row) => (
        <FamilyPerson key={row.id} row={row} title={gotLineFor(row, member)}>
          <Button
            label="Accept"
            accessibilityLabel={answerName("Accept", row)}
            disabled={disabled}
            onPress={() => void answer(row, true)}
            style={adaptiveText}
            testID={`family-accept-${row.id}`}
          />
          <Button
            kind="secondary"
            label="Decline"
            accessibilityLabel={answerName("Decline", row)}
            disabled={disabled}
            onPress={() => decline(row)}
            style={adaptiveText}
            testID={`family-decline-${row.id}`}
          />
        </FamilyPerson>
      ))}
      {rows?.links.map((row) => (
        <FamilyPerson key={row.id} row={row} lines={[familyLabel(row)]}>
          <Button
            kind="secondary"
            label="Remove"
            accessibilityLabel={`Remove ${displayName(row)}`}
            disabled={disabled}
            onPress={() => remove(row)}
            testID={`family-remove-${row.id}`}
          />
        </FamilyPerson>
      ))}
      {rows?.sent.map((row) => (
        <FamilyPerson key={row.id} row={row} lines={[waitingLine(row)]}>
          <Button
            kind="secondary"
            label={CANCEL_REQUEST}
            accessibilityLabel={`${CANCEL_REQUEST} to ${displayName(row)}`}
            disabled={disabled}
            onPress={() => void act(() => backend.cancelFamily(row.id))}
            testID={`family-cancel-${row.id}`}
          />
        </FamilyPerson>
      ))}
      {canAct ? (
        <Button
          kind="secondary"
          label={ADD_FAMILY}
          onPress={() => router.push(`/profile/add-family?member=${member.id}` as Href)}
          testID="add-family"
        />
      ) : null}
    </Card>
  );
}
