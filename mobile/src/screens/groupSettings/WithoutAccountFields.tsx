import { StyleSheet, View } from "react-native";

import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";
import { formatPhoneAsYouType } from "@/shared/sanitize";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

/** Name, email and phone of a member who doesn't use two42. */
export function WithoutAccountFields({
  draft,
  errors,
  disabled,
  onChange,
}: {
  draft: WithoutAccountDraft;
  errors: WithoutAccountErrors;
  disabled?: boolean;
  onChange: (draft: WithoutAccountDraft, field: keyof WithoutAccountDraft) => void;
}) {
  const set = (field: keyof WithoutAccountDraft, value: string) => onChange({ ...draft, [field]: value }, field);
  return (
    <View style={styles.stack}>
      <AdaptiveRow style={styles.names}>
        <View style={adaptiveText}>
          <Field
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
      <Field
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
        label="Phone"
        value={draft.phone}
        onChangeText={(v) => set("phone", formatPhoneAsYouType(v))}
        autoComplete="off"
        keyboardType="phone-pad"
        editable={!disabled}
        error={errors.phone}
        testID="without-account-phone"
      />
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
