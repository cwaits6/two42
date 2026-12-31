import { useImperativeHandle, useRef, type Ref } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";

import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";
import { formatPhoneAsYouType } from "@/shared/sanitize";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

type Fields = keyof WithoutAccountDraft;

export type WithoutAccountFieldsHandle = { focusFirstError: (errors: WithoutAccountErrors) => void };

/** Name, email and phone of a member who doesn't use two42; `nameOnly` leaves out the email and phone. */
export function WithoutAccountFields({
  draft,
  errors,
  disabled,
  nameOnly,
  onChange,
  ref,
}: {
  draft: WithoutAccountDraft;
  errors: WithoutAccountErrors;
  disabled?: boolean;
  nameOnly?: boolean;
  onChange: (draft: WithoutAccountDraft, field: Fields) => void;
  ref?: Ref<WithoutAccountFieldsHandle>;
}) {
  const colors = useColors();
  const first = useRef<TextInputInstance>(null);
  const last = useRef<TextInputInstance>(null);
  const email = useRef<TextInputInstance>(null);
  const phone = useRef<TextInputInstance>(null);
  useImperativeHandle(ref, () => ({
    focusFirstError(found) {
      const inOrder = [
        [found.firstName, first],
        [found.lastName, last],
        [found.email, email],
        [found.phone, phone],
      ] as const;
      inOrder.find(([error]) => error)?.[1].current?.focus();
    },
  }));
  const set = (field: Fields, value: string) => onChange({ ...draft, [field]: value }, field);
  return (
    <View style={styles.stack}>
      <AdaptiveRow style={styles.names}>
        <View style={adaptiveText}>
          <Field
            ref={first}
            label="First name *"
            value={draft.firstName}
            onChangeText={(v) => set("firstName", v)}
            autoComplete="off"
            maxLength={100}
            editable={!disabled}
            error={errors.firstName}
            testID="without-account-first"
          />
        </View>
        <View style={adaptiveText}>
          <Field
            ref={last}
            label="Last name *"
            value={draft.lastName}
            onChangeText={(v) => set("lastName", v)}
            autoComplete="off"
            maxLength={100}
            editable={!disabled}
            error={errors.lastName}
            testID="without-account-last"
          />
        </View>
      </AdaptiveRow>
      {nameOnly ? null : (
        <>
          <Field
            ref={email}
            label="Email"
            value={draft.email}
            onChangeText={(v) => set("email", v)}
            autoComplete="off"
            autoCapitalize="none"
            keyboardType="email-address"
            maxLength={254}
            editable={!disabled}
            error={errors.email}
            testID="without-account-email"
          />
          <Field
            ref={phone}
            label="Phone"
            value={draft.phone}
            onChangeText={(v) => set("phone", formatPhoneAsYouType(v))}
            autoComplete="off"
            keyboardType="phone-pad"
            editable={!disabled}
            error={errors.phone}
            testID="without-account-phone"
          />
        </>
      )}
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  names: { gap: space.lg, alignItems: "flex-start" },
});
