import { useRouter, type Href } from "expo-router";
import { Alert } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import {
  ADD_FAMILY,
  answerName,
  CANCEL_REQUEST,
  DECLINE_OWN_BODY,
  declineTitle,
  FAMILY_EMPTY,
  FAMILY_HEADING,
  FAMILY_HELP,
  familyLabel,
  gotLine,
  hiddenLine,
  removeBody,
  removeTitle,
  waitingLine,
  type FamilyRow,
} from "@/shared/familyLinks";
import { displayName } from "@/shared/names";
import { colors } from "@/theme/tokens";
import { adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { FamilyPerson } from "./FamilyPerson";
import { useFamilyRows } from "./useFamilyRows";

/** The member's own parents and children in other households, and the requests between them. */
export function FamilyCard({ refreshes }: { refreshes: number }) {
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, rows, busy, act } = useFamilyRows(() => backend.myFamily(), viewer.userId, refreshes);

  // Asked first: the person can't ask again after it.
  const decline = (row: FamilyRow) =>
    Alert.alert(declineTitle(row), DECLINE_OWN_BODY, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Decline",
        style: "destructive",
        onPress: () =>
          void act(async () => {
            const result = await backend.declineFamily(row.id);
            // Nothing left to decline is as good as declined.
            return !result.ok && result.gone ? { ok: true } : result;
          }),
      },
    ]);
  const remove = (row: FamilyRow) =>
    Alert.alert(removeTitle(row), removeBody(row), [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void act(() => backend.removeFamily(row.id)) },
    ]);

  return (
    <Card testID="family-card">
      <Text variant="heading" accessibilityRole="header">
        {FAMILY_HEADING}
      </Text>
      <Text variant="callout" color={colors.muted}>
        {FAMILY_HELP}
      </Text>
      {state.status === "loading" ? <Loading rows={1} label="Loading your family" /> : null}
      {state.status === "failed" ? <Failed what="the family links" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && state.data.length === 0 ? <Text variant="body">{FAMILY_EMPTY}</Text> : null}
      {rows?.got.map((row) => (
        <FamilyPerson key={row.id} row={row} title={gotLine(row)}>
          <Button
            label="Accept"
            accessibilityLabel={answerName("Accept", row)}
            disabled={busy}
            onPress={() => void act(() => backend.acceptFamily(row.id))}
            style={adaptiveText}
            testID={`family-accept-${row.id}`}
          />
          <Button
            kind="secondary"
            label="Decline"
            accessibilityLabel={answerName("Decline", row)}
            disabled={busy}
            onPress={() => decline(row)}
            style={adaptiveText}
            testID={`family-decline-${row.id}`}
          />
        </FamilyPerson>
      ))}
      {rows?.links.map((row) => (
        <FamilyPerson key={row.id} row={row} lines={[familyLabel(row), hiddenLine(row)]}>
          <Button
            kind="secondary"
            label="Remove"
            accessibilityLabel={`Remove ${displayName(row)}`}
            disabled={busy}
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
            disabled={busy}
            onPress={() => void act(() => backend.cancelFamily(row.id))}
            testID={`family-cancel-${row.id}`}
          />
        </FamilyPerson>
      ))}
      <Button
        kind="secondary"
        label={ADD_FAMILY}
        onPress={() => router.push("/profile/add-family" as Href)}
        testID="add-family"
      />
    </Card>
  );
}
