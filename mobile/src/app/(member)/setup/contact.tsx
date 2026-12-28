import { useRouter, type Href } from "expo-router";
import { useState } from "react";

import { useSetup } from "@/screens/setup/SetupContext";
import { StepIntro } from "@/screens/setup/parts";
import { contactErrors, type SetupErrors } from "@/screens/setupForm";
import { formatPhoneAsYouType } from "@/shared/sanitize";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

type PhoneField = "phone_mobile" | "phone_home" | "phone_work";

export default function Contact() {
  const colors = useColors();
  const { fields, change, email } = useSetup();
  const router = useRouter();
  const [errors, setErrors] = useState<SetupErrors>({});
  const [extraPhones, setExtraPhones] = useState(!!(fields.phone_home || fields.phone_work));

  const phone = (field: PhoneField, label: string, extra: object = {}) => (
    <Field
      label={label}
      value={fields[field]}
      onChangeText={(value) => {
        change({ [field]: formatPhoneAsYouType(value) });
        setErrors(({ [field]: _cleared, ...rest }) => rest);
      }}
      error={errors[field]}
      keyboardType="phone-pad"
      testID={`setup-${field}`}
      {...extra}
    />
  );

  function next() {
    const found = contactErrors(fields);
    setErrors(found);
    if (Object.keys(found).length === 0) router.push("/setup/household" as Href);
  }

  return (
    <Screen>
      <StepIntro step="Contact" intro="Only signed-in members of your church can see these." />
      <Card>{phone("phone_mobile", "Mobile phone", { autoComplete: "tel" })}</Card>
      <Card>
        <Text variant="label" color={colors.subtle}>
          Email
        </Text>
        <Text variant="body" selectable>
          {email || "No email on file"}
        </Text>
        <Text variant="caption" color={colors.muted}>
          You can change your email in Settings after you finish setup.
        </Text>
        <SwitchRow
          label="Hide my email from the directory"
          value={fields.hide_email}
          onChange={(value) => change({ hide_email: value })}
        />
      </Card>
      {extraPhones ? (
        <Card>
          {phone("phone_home", "Home phone")}
          {phone("phone_work", "Work phone")}
        </Card>
      ) : (
        <Button kind="secondary" label="Add home or work phone" onPress={() => setExtraPhones(true)} />
      )}
      <Button label="Continue" onPress={next} testID="setup-continue" />
    </Screen>
  );
}
