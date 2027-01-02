import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet } from "react-native";

import type { HouseholdPerson } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { askToRemove } from "@/screens/askToRemove";
import { SuggestedChildrenCard } from "@/screens/SuggestedChildrenCard";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { useSideControl } from "@/screens/useSideControl";
import { backend } from "@/services";
import { formatAnniversary, relLabel } from "@/shared/directoryDates";
import { addressLines, monthDay } from "@/shared/format";
import { displayName, initials } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Avatar, HouseholdPhoto } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

/** A gender reaches only a person who has a profile, so a listed child stays "Child". */
const relationshipOf = (p: HouseholdPerson) => (p.relationship ? relLabel(p.relationship, p.gender) : null);

export default function Household() {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  const beside = useSideControl();
  const { state, reload, refresh, refreshing } = useOwnProfile("/household");
  const [removing, setRemoving] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const data = state.status === "ready" ? state.data : null;
  const household = data?.household ?? null;
  const address = household ? addressLines(household) : "";
  const anniversary =
    household?.anniversary_month && household.anniversary_day
      ? formatAnniversary(household.anniversary_month, household.anniversary_day, household.anniversary_year)
      : "";
  const withAccount = household?.people.filter((p) => !p.noAccount) ?? [];
  const others = household?.people.filter((p) => p.noAccount) ?? [];
  const hasMemberWithoutAccount = others.some((p) => p.isMember);
  const open = (screen: string) => router.push(`/profile/${screen}` as Href);

  function confirmRemove(person: HouseholdPerson) {
    if (!household) return;
    const name = person.first_name ?? displayName(person);
    const remove = async () => {
      setRemoving(person.id);
      setFailure(null);
      const result = await backend.removeHouseholdPerson(viewer, household.id, person.id, name);
      setRemoving(null);
      if (result.ok) refresh();
      else setFailure(result.message);
    };
    askToRemove(
      `Remove ${name} from your household?`,
      "They won’t be listed with your household in the directory anymore.",
      "Remove from household",
      () => void remove(),
    );
  }

  return (
    <>
      <Stack.Screen options={pageTitle("Household")} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button hidden={!household?.canEdit} onPress={() => open("household-edit")}>
          Edit
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {data && !household ? <Empty message="You aren’t in a household yet." /> : null}
        {data && household ? (
          <>
            <HouseholdPhoto photo={household.photo_url} familyName={household.family_name} />
            <Text variant="title">{household.family_name ?? "Household"}</Text>
            <RowGroup title="Household details">
              {household.phoneOwner ? (
                <Row
                  label={household.phoneOwner.phone_mobile ? formatPhone(household.phoneOwner.phone_mobile) : "None"}
                  detail={household.phoneOwner.label}
                />
              ) : (
                <Row label={household.phone_home ? formatPhone(household.phone_home) : "None"} detail="shared home phone" />
              )}
              <Row label={address || "None"} detail="address" />
              <Row label={anniversary || "None"} detail="anniversary" />
            </RowGroup>
            {household.canEdit ? <SuggestedChildrenCard householdId={household.id} onAdded={refresh} /> : null}
            <RowGroup title="Members with an account">
              <Row
                label={displayName(data.profile)}
                detail="You"
                leading={<Avatar initials={initials(data.profile)} size={36} photo={data.profile.avatar_url} />}
              />
              {withAccount.map((p) => (
                <Row
                  key={p.id}
                  label={displayName(p)}
                  testID={`household-member-${p.first_name}`}
                  detail={[relationshipOf(p), household.canEdit ? null : "They edit their own profile"]
                    .filter(Boolean)
                    .join(" · ")}
                  leading={<Avatar initials={initials(p)} size={36} photo={p.avatar_url} />}
                  onPress={household.canEdit ? () => open(`household-member/${p.id}`) : undefined}
                  accessibilityHint={household.canEdit ? "Edits their details" : undefined}
                />
              ))}
              {withAccount.length === 0 ? <Row label="No one else in your household has an account yet." /> : null}
            </RowGroup>
            {household.canEdit ? (
              <Button kind="secondary" label="Add a member" onPress={() => open("household-add-member")} />
            ) : null}
            <RowGroup title="Others in your household">
              {others.map((p) => (
                <Row
                  key={p.id}
                  label={displayName(p)}
                  detail={[
                    relationshipOf(p),
                    p.isMember ? "No account" : monthDay(p.birth_month, p.birth_day) ? `Birthday ${monthDay(p.birth_month, p.birth_day)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  leading={<Avatar initials={initials(p)} size={36} photo={p.avatar_url} />}
                  {...beside(
                    household.canEdit ? (
                      <AdaptiveRow style={styles.actions}>
                        <Button
                          kind="plain"
                          label="Edit"
                          testID={`edit-person-${p.first_name}`}
                          accessibilityLabel={`Edit ${displayName(p)}`}
                          disabled={!!removing}
                          onPress={() => open(p.isMember ? `household-member/${p.id}` : `household-member/${p.id}?kind=person`)}
                        />
                        {p.isMember ? null : (
                          <Button
                            kind="plain"
                            label="Remove"
                            accessibilityLabel={`Remove ${displayName(p)}`}
                            busy={removing === p.id}
                            disabled={!!removing}
                            onPress={() => confirmRemove(p)}
                          />
                        )}
                      </AdaptiveRow>
                    ) : undefined,
                  )}
                />
              ))}
              {others.length === 0 ? <Row label="No one without an account yet." /> : null}
            </RowGroup>
            <Text variant="callout" color={colors.muted}>
              {household.canEdit
                ? "Children, parents and anyone else who doesn’t have their own account. If they already have one, use Add a member instead."
                : "Children, parents and anyone else who doesn’t have their own account."}
            </Text>
            {household.canEdit && hasMemberWithoutAccount ? (
              <Text variant="callout" color={colors.muted}>
                Only a church admin can take a member marked No account out of the household.
              </Text>
            ) : null}
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert">
                {failure}
              </Text>
            ) : null}
            {household.canEdit ? (
              <Button kind="secondary" label="Add someone without an account" onPress={() => open("household-add-person")} />
            ) : (
              <Text variant="callout" color={colors.muted}>
                The household’s primary member or spouse edits these details.
              </Text>
            )}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.xs },
});
