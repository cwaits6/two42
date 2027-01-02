import type { Ref } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";

import {
  SAY_NAME_EXAMPLE,
  SAY_NAME_HELP_LEAD,
  servicesFor,
  socialFieldId,
  type MoreDetailsErrors,
  type MoreDetailsState,
} from "@/shared/moreDetailsForm";
import { socialServiceName, websiteLabel, type WebsiteKind } from "@/shared/socialProfiles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

const KINDS: WebsiteKind[] = ["website", "business"];

function RemoveButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button kind="plain" label="Remove" accessibilityLabel={label} onPress={onPress} style={styles.remove} />;
}

/** A detail's label with its Remove button beside it. */
function Heading({ label, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: () => void }) {
  return (
    <View style={styles.heading}>
      <Text variant="bodyStrong" style={styles.headingText}>
        {label}
      </Text>
      <Button kind="plain" label="Remove" accessibilityLabel={removeLabel} onPress={onRemove} />
    </View>
  );
}

/**
 * Details a person adds one at a time below the usual fields. None shows as an
 * empty field until it is added, and removing one clears it on save.
 */
/** The error ids of the shown inputs, top to bottom, for focusing the first invalid one. */
export function moreDetailsInputOrder(state: MoreDetailsState): string[] {
  return [
    ...(state.workEmail !== null ? ["work_email"] : []),
    ...(state.website ? ["website_url"] : []),
    ...state.social.map((row) => socialFieldId(row.key)),
    ...(state.sayName ? ["phonetic_first_name", "phonetic_last_name"] : []),
  ];
}

export function MoreDetailsCard({
  state,
  onChange,
  errors,
  inputRef,
}: {
  state: MoreDetailsState;
  onChange: (next: MoreDetailsState) => void;
  errors: MoreDetailsErrors;
  inputRef: (id: string) => Ref<TextInputInstance>;
}) {
  const colors = useColors();
  const nextKey = state.social.reduce((max, row) => Math.max(max, row.key), -1) + 1;
  const free = servicesFor(state, null);

  const addSocial = () => {
    const options = [...free.map((s) => s.name), "Cancel"];
    showActionSheet({ title: "Add a social profile", options, cancelButtonIndex: free.length }, (index) => {
      const chosen = free[index];
      if (chosen) onChange({ ...state, social: [...state.social, { key: nextKey, service: chosen.service, value: "" }] });
    });
  };

  const chooseKind = () => {
    const options = [...KINDS.map(websiteLabel), "Cancel"];
    const selectedIndex = state.website ? KINDS.indexOf(state.website.kind) : undefined;
    showActionSheet({ title: "Shown as", options, cancelButtonIndex: KINDS.length, selectedIndex }, (index) => {
      const kind = KINDS[index];
      if (kind && state.website) onChange({ ...state, website: { ...state.website, kind } });
    });
  };

  return (
    <Card>
      <Text variant="heading">More details</Text>

      {state.workEmail !== null ? (
        <View style={styles.detail}>
          <Field
            ref={inputRef("work_email")}
            label="Work email"
            value={state.workEmail}
            onChangeText={(workEmail) => onChange({ ...state, workEmail })}
            error={errors.work_email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            autoFocus={state.workEmail === ""}
          />
          <RemoveButton label="Remove work email" onPress={() => onChange({ ...state, workEmail: null })} />
        </View>
      ) : null}

      {state.website ? (
        <View style={styles.detail}>
          <Field
            ref={inputRef("website_url")}
            label="Website"
            value={state.website.url}
            onChangeText={(url) => onChange({ ...state, website: { ...state.website!, url } })}
            error={errors.website_url}
            hint="Use an address that starts with https://."
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="url"
            autoFocus={state.website.url === ""}
          />
          <View style={styles.kind}>
            <Text variant="label" color={colors.subtle}>
              Shown as
            </Text>
            <Button
              kind="secondary"
              label={`${websiteLabel(state.website.kind)} ▾`}
              accessibilityLabel={`Shown as ${websiteLabel(state.website.kind)}`}
              accessibilityHint="Choose Website or Business"
              onPress={chooseKind}
            />
          </View>
          <RemoveButton label="Remove website" onPress={() => onChange({ ...state, website: null })} />
        </View>
      ) : null}

      {state.social.map((row) => {
        const name = row.service ? socialServiceName(row.service) : "Social profile";
        return (
          <View key={row.key} style={styles.detail}>
            <Field
              ref={inputRef(socialFieldId(row.key))}
              label={name}
              value={row.value}
              onChangeText={(value) =>
                onChange({ ...state, social: state.social.map((r) => (r.key === row.key ? { ...r, value } : r)) })
              }
              error={errors[socialFieldId(row.key)]}
              hint="Type the username, or paste a link to the profile."
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus={row.value === ""}
            />
            <RemoveButton
              label={`Remove ${name}`}
              onPress={() => onChange({ ...state, social: state.social.filter((r) => r.key !== row.key) })}
            />
          </View>
        );
      })}

      {state.sayName ? (
        <View style={styles.detail}>
          <Heading
            label="How to say your name"
            removeLabel="Remove how to say your name"
            onRemove={() => onChange({ ...state, sayName: null })}
          />
          <Text variant="caption" color={colors.muted}>
            {SAY_NAME_HELP_LEAD}{" "}
            <Text variant="caption" color={colors.muted} style={styles.example}>
              {SAY_NAME_EXAMPLE}
            </Text>
            .
          </Text>
          <Field
            ref={inputRef("phonetic_first_name")}
            label="First name"
            value={state.sayName.first}
            onChangeText={(first) => onChange({ ...state, sayName: { ...state.sayName!, first } })}
            error={errors.phonetic_first_name}
            autoCorrect={false}
            autoFocus={!state.sayName.first && !state.sayName.last}
          />
          <Field
            ref={inputRef("phonetic_last_name")}
            label="Last name"
            value={state.sayName.last}
            onChangeText={(last) => onChange({ ...state, sayName: { ...state.sayName!, last } })}
            error={errors.phonetic_last_name}
            autoCorrect={false}
          />
        </View>
      ) : null}

      <View style={styles.adds}>
        {state.workEmail === null ? (
          <Button kind="secondary" label="Add a work email" onPress={() => onChange({ ...state, workEmail: "" })} />
        ) : null}
        {state.website ? null : (
          <Button
            kind="secondary"
            label="Add a website"
            onPress={() => onChange({ ...state, website: { url: "", kind: "website" } })}
          />
        )}
        {free.length > 0 ? <Button kind="secondary" label="Add a social profile" onPress={addSocial} /> : null}
        {state.sayName ? null : (
          <Button
            kind="secondary"
            label="Add how to say your name"
            onPress={() => onChange({ ...state, sayName: { first: "", last: "" } })}
          />
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  detail: { gap: space.sm },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  headingText: { flexShrink: 1 },
  kind: { gap: space.xs, alignItems: "flex-start" },
  example: { fontStyle: "italic" },
  adds: { gap: space.sm },
  remove: { alignSelf: "flex-end" },
});
