import { useFocusEffect, useRouter, type Href } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useCallback, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { HouseholdMatch } from "@/data/setupWrites";
import { RelationshipChoice } from "@/screens/churchAdmin/RelationshipChoice";
import { FamilyQuestion } from "@/screens/family/FamilyQuestion";
import { useSetup, type SetupHousehold } from "@/screens/setup/SetupContext";
import { DateFields, Failure, StepIntro } from "@/screens/setup/parts";
import {
  ADDABLE,
  householdErrors,
  newHouseholdName,
  relationshipLabel,
  setupSurname,
  type SetupErrors,
} from "@/screens/setupForm";
import { backend } from "@/services";
import { canChangeHousehold, isJoinRelationship } from "@/shared/household";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

const OWN_HOUSEHOLD_HELP = "For a home of your own. You can add the people you live with next.";

export default function Household() {
  const colors = useColors();
  const {
    viewer,
    profile,
    fields,
    household,
    setHousehold,
    joinStored,
    setJoinStored,
    matches,
    setMatches,
    familyHouseholds,
    familyChoices,
    setFamilyChoices,
    people,
    removePerson,
    clearPeople,
    stored,
    anniversary,
    setAnniversary,
  } = useSetup();
  const router = useRouter();
  const [errors, setErrors] = useState<SetupErrors>({});
  const [busy, setBusy] = useState<"find" | "add" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const surname = setupSurname(fields.last_name);
  const hasSpouse = people.some((person) => person.relationship === "spouse");
  // The database refuses anyone else's additions, which would leave them stuck
  // in setup. Whoever adds a household is its primary.
  const canAddPeople =
    household !== null &&
    (household.joined ? household.relationship === "spouse" : household.added || canChangeHousehold(profile));

  // A finish that failed offline holds the join without knowing it was stored,
  // so the server is asked again each time the member comes back to this step.
  const heldHousehold = household?.joined && joinStored && stored.size === 0 ? household.id : null;
  useFocusEffect(
    useCallback(() => {
      if (!heldHousehold) return;
      let left = false;
      void backend.joinMayBeStored(viewer, heldHousehold).then((held) => {
        // An answer from before the member moved on could undo a later finish.
        if (!left && !held) setJoinStored(false);
      });
      return () => {
        left = true;
      };
    }, [viewer, heldHousehold, setJoinStored]),
  );

  async function find() {
    if (!surname) {
      setErrors({ household: "Enter a last name." });
      return;
    }
    setBusy("find");
    setFailure(null);
    const result = await backend.findHouseholds(surname);
    setBusy(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setMatches(surname, result.matches);
    setErrors({});
  }

  function join(match: HouseholdMatch) {
    setHousehold({ id: match.id, name: match.family_name, added: false, joined: true, relationship: null });
    setErrors({});
  }

  /** Changes the join, asking first when that clears people already added. */
  function changeJoin(next: SetupHousehold | null) {
    const apply = () => {
      clearPeople();
      setHousehold(next);
      setErrors({});
    };
    if (people.length === 0) {
      apply();
      return;
    }
    Alert.alert("Remove the people you added?", "The people you entered here won't be saved.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove them", style: "destructive", onPress: apply },
    ]);
  }

  async function add() {
    if (!surname || busy) return;
    setBusy("add");
    setFailure(null);
    const name = newHouseholdName(surname);
    const result = await backend.addOwnHousehold(name);
    setBusy(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setHousehold({ id: result.id, name, added: true, joined: false, relationship: null });
    setErrors({});
  }

  function next() {
    const found = householdErrors(
      household !== null,
      hasSpouse ? anniversary : undefined,
      household?.joined ? household.relationship : undefined,
    );
    setErrors(found);
    if (Object.keys(found).length === 0) router.push("/setup/work" as Href);
  }

  const unresolved = errors.household ? (
    <Text variant="caption" color={colors.danger} accessibilityRole="alert">
      {errors.household}
    </Text>
  ) : null;

  return (
    <Screen>
      <StepIntro step="Household" intro="The people you live with, listed together in the directory." />
      {household ? (
        <Card>
          <AdaptiveRow style={styles.resolved}>
            <Icon name="checkCircleFilled" size={24} tintColor={colors.clayText} />
            <View style={styles.text}>
              <Text variant="bodyStrong">{household.name ?? "Your household"}</Text>
              {!household.joined || joinStored ? (
                <Text variant="callout" color={colors.muted}>
                  {household.added ? "Household added." : "You’re in this household."}
                </Text>
              ) : null}
            </View>
          </AdaptiveRow>
          {household.joined ? (
            <>
              <RelationshipChoice
                value={household.relationship}
                help="Choose Child if you live with your parents, whatever your age."
                error={errors.relationship ?? null}
                onChange={(next) => {
                  if (isJoinRelationship(next) && next !== household.relationship) changeJoin({ ...household, relationship: next });
                }}
                disabled={joinStored}
              />
              {joinStored ? null : (
                <Button
                  kind="secondary"
                  label="Choose a different household"
                  onPress={() => changeJoin(null)}
                  testID="setup-different-household"
                />
              )}
            </>
          ) : null}
        </Card>
      ) : matches === null ? (
        <Card>
          <Text variant="body">{`We’ll look for a household under your last name, ${surname}.`}</Text>
          <Button
            label="Find my household"
            busy={busy === "find"}
            disabled={!!busy}
            onPress={find}
            testID="setup-find-household"
          />
          {unresolved}
        </Card>
      ) : matches.length > 0 ? (
        <>
          <Text variant="bodyStrong">Is one of these your household?</Text>
          {matches.map((match) => (
            <Card key={match.id}>
              <Text variant="bodyStrong">{match.family_name}</Text>
              {match.members.length > 0 ? (
                <Text variant="callout" color={colors.muted}>
                  {match.members.map((member) => member.name).join(", ")}
                </Text>
              ) : null}
              <Button
                label="Join this household"
                accessibilityLabel={`Join this household, ${match.family_name}`}
                disabled={!!busy}
                onPress={() => join(match)}
                testID={`setup-join-${match.id}`}
              />
            </Card>
          ))}
          <Button
            kind="secondary"
            label="I have my own household"
            accessibilityHint={OWN_HOUSEHOLD_HELP}
            busy={busy === "add"}
            disabled={!!busy}
            onPress={add}
            testID="setup-own-household"
          />
          <Text variant="callout" color={colors.muted}>
            {OWN_HOUSEHOLD_HELP}
          </Text>
          {unresolved}
        </>
      ) : (
        <Card>
          <Text variant="body">
            {`No household was found under ${surname}. Add one, and you can add the people you live with next.`}
          </Text>
          <Button label="Add household" busy={busy === "add"} disabled={!!busy} onPress={add} />
          {unresolved}
        </Card>
      )}
      <Failure message={failure} />

      <FamilyQuestion
        households={familyHouseholds}
        choices={familyChoices}
        onChange={setFamilyChoices}
        gender={fields.gender}
      />
      {canAddPeople ? (
        <Card>
          <Text variant="heading">People in your household</Text>
          <Text variant="callout" color={colors.muted}>
            Optional. Add anyone who lives with you and doesn’t have their own account.
          </Text>
          {people.map((person) => (
            <AdaptiveRow key={person.key} style={styles.person}>
              <View style={styles.text}>
                <Text variant="bodyStrong">{`${person.first_name} ${person.last_name || surname}`}</Text>
                <Text variant="callout" color={colors.muted}>
                  {relationshipLabel(person.relationship)}
                </Text>
              </View>
              {/* A failed finish may already have stored this person; removing them here wouldn't delete the row. */}
              {stored.has(person.key) ? null : (
                <Button
                  kind="plain"
                  label="Remove"
                  accessibilityLabel={`Remove ${person.first_name}`}
                  onPress={() => removePerson(person.key)}
                />
              )}
            </AdaptiveRow>
          ))}
          {hasSpouse ? (
            <>
              <Text variant="label" color={colors.subtle}>
                Anniversary
              </Text>
              <DateFields
                prefix="anniversary"
                value={anniversary}
                onChange={(date) => {
                  setAnniversary(date);
                  setErrors({});
                }}
                errors={errors}
              />
              <Text variant="caption" color={colors.muted}>
                The year is optional.
              </Text>
            </>
          ) : null}
          <View style={styles.adds}>
            {ADDABLE.filter((choice) => choice.relationship !== "spouse" || !hasSpouse).map((choice) => (
              <Button
                key={choice.relationship}
                kind="secondary"
                label={choice.label}
                onPress={() => router.push(`/setup/add-person?relationship=${choice.relationship}` as Href)}
              />
            ))}
          </View>
        </Card>
      ) : null}
      <Button label="Continue" onPress={next} testID="setup-continue" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  resolved: { gap: space.md },
  person: { gap: space.sm, paddingVertical: space.xs },
  text: { ...adaptiveText, gap: 2 },
  adds: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
