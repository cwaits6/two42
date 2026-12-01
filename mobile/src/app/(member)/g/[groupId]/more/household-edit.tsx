import { Stack, useRouter } from "expo-router";
import { useState } from "react";

import type { OwnHousehold } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { householdForm, householdUpdate, type HouseholdForm } from "@/screens/householdForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

function Form({ household }: { household: OwnHousehold }) {
  const { viewer } = useGroup();
  const router = useRouter();
  const [form, setForm] = useState<HouseholdForm>(() => householdForm(household));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (key: keyof HouseholdForm, label: string, extra: object = {}) => (
    <Field label={label} value={form[key]} onChangeText={(value) => setForm({ ...form, [key]: value })} {...extra} />
  );

  async function save() {
    const result = householdUpdate(form, household, viewer.userId);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    if (Object.keys(result.update).length === 0) {
      router.back();
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await backend.saveHousehold(viewer, household.id, result.update);
    setBusy(false);
    if (saved.ok) router.back();
    else setError(saved.message);
  }

  return (
    <>
      <Card>
        {field("family_name", "Household name *")}
        {household.phoneOwner ? (
          <Text variant="callout" color={colors.muted}>
            {`Household phone: ${household.phoneOwner.label}. Change it on the web.`}
          </Text>
        ) : (
          field("phone_home", "Shared home phone", { keyboardType: "phone-pad" })
        )}
      </Card>
      <Card>
        <Text variant="heading">Address</Text>
        {field("address_line1", "Street address", { autoComplete: "street-address" })}
        {field("address_line2", "Apt / unit")}
        {field("city", "City")}
        {field("state", "State", { autoCapitalize: "characters", maxLength: 2 })}
        {field("postal_code", "ZIP", { keyboardType: "number-pad" })}
      </Card>
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
      {error ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button label="Save household" busy={busy} onPress={save} />
    </>
  );
}

export default function EditHousehold() {
  const { state, reload } = useOwnProfile("/household/edit");
  const household = state.status === "ready" ? state.data?.household : null;
  return (
    <>
      <Stack.Screen options={{ title: "Edit household", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit ? <Form household={household} /> : null}
      </Screen>
    </>
  );
}
