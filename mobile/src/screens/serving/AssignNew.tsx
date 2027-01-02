import type { Ref } from "react";
import { StyleSheet, View } from "react-native";

import { WithoutAccountFields, type WithoutAccountFieldsHandle } from "@/screens/groupSettings/WithoutAccountFields";
import { matchingName, type AssignableMember } from "@/shared/assignable";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

/**
 * Add someone new, the second page of Who's serving?: a person who does not use two42, added to the
 * group and the team and put on the date by the sheet's Save. The sheet holds what is typed, so
 * going back to the list loses nothing.
 */
export function AssignNew({
  teamName,
  groupName,
  people,
  draft,
  errors,
  invite,
  busy,
  fields,
  onChange,
  onInvite,
  onUse,
}: {
  teamName: string;
  groupName: string;
  /** Everyone in the group the viewer could choose instead of adding a second time. */
  people: AssignableMember[];
  draft: WithoutAccountDraft;
  errors: WithoutAccountErrors;
  invite: boolean;
  busy: boolean;
  fields: Ref<WithoutAccountFieldsHandle>;
  onChange: (draft: WithoutAccountDraft, field: keyof WithoutAccountDraft) => void;
  onInvite: (invite: boolean) => void;
  onUse: (person: AssignableMember) => void;
}) {
  const already = matchingName(people, draft.firstName, draft.lastName);
  return (
    <>
      <Text variant="callout" color={colors.muted}>
        {`For someone who does not use two42. We add them to ${groupName} and ${teamName}, and put them on this date.`}
      </Text>
      <WithoutAccountFields ref={fields} draft={draft} errors={errors} disabled={busy} onChange={onChange} />
      {already.map((person) => (
        <Card key={person.id} style={styles.already}>
          <View accessible accessibilityLiveRegion="polite">
            <Text variant="body">{`${person.name} is already in ${groupName}.`}</Text>
          </View>
          <Button
            kind="secondary"
            label={`Use ${person.name} instead`}
            disabled={busy}
            onPress={() => onUse(person)}
            testID="assign-use-instead"
          />
        </Card>
      ))}
      {draft.email.trim() ? (
        <SwitchRow
          label="Invite them to two42"
          detail="We email them a link to set up their account."
          value={invite}
          onChange={onInvite}
          disabled={busy}
          testID="assign-invite"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  already: { gap: space.md },
});
