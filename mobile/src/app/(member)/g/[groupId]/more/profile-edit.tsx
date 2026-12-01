import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { OwnProfile } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { profileForm, profileUpdate, type ProfileForm, type ProfileFormErrors } from "@/screens/profileForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

function Form({ profile, email }: { profile: OwnProfile; email: string | null }) {
  const { viewer } = useGroup();
  const router = useRouter();
  const [form, setForm] = useState<ProfileForm>(() => profileForm(profile));
  const [errors, setErrors] = useState<ProfileFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof ProfileForm) => (value: string | boolean) => setForm({ ...form, [field]: value });

  async function save() {
    const result = profileUpdate(form, profile);
    if ("errors" in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    if (Object.keys(result.update).length === 0) {
      router.back();
      return;
    }
    setBusy(true);
    const saved = await backend.saveProfile(viewer, result.update);
    setBusy(false);
    if (saved.ok) router.back();
    else setFailure(saved.message);
  }

  const field = (key: keyof ProfileForm, label: string, extra: object = {}) => (
    <Field label={label} value={form[key] as string} onChangeText={set(key)} error={errors[key]} {...extra} />
  );

  return (
    <>
      <Card>
        <Text variant="heading">Name</Text>
        {field("first_name", "First name *", { autoComplete: "given-name" })}
        {field("last_name", "Last name", { autoComplete: "family-name" })}
        {field("preferred_name", "Preferred name")}
      </Card>
      <Card>
        <Text variant="heading">Phone</Text>
        {field("phone_mobile", "Mobile phone", { keyboardType: "phone-pad", autoComplete: "tel" })}
        {field("phone_home", "Home phone", { keyboardType: "phone-pad" })}
        {field("phone_work", "Work phone", { keyboardType: "phone-pad" })}
      </Card>
      <Card>
        <Text variant="heading">Email</Text>
        <Text variant="body">{email ?? "No email on file"}</Text>
        <Text variant="caption" color={colors.muted}>
          To change your email, go to Settings on the web.
        </Text>
        <SwitchRow label="Hide my email from the directory" value={form.hide_email} onChange={set("hide_email")} />
      </Card>
      <Card>
        <Text variant="heading">Birthday</Text>
        <View style={styles.row}>
          <View style={styles.cell}>{field("birth_month", "Month", { keyboardType: "number-pad", placeholder: "3" })}</View>
          <View style={styles.cell}>{field("birth_day", "Day", { keyboardType: "number-pad", placeholder: "14" })}</View>
          <View style={styles.cell}>{field("birth_year", "Year", { keyboardType: "number-pad" })}</View>
        </View>
      </Card>
      <Card>
        <Text variant="heading">What you do</Text>
        {field("occupation", "Occupation")}
        {field("employer", "Employer")}
        <Text variant="caption" color={colors.muted}>
          Sharing what you do helps people in your groups find help from someone they know.
        </Text>
      </Card>
      <Card>
        <SwitchRow
          label="Hide me from the directory"
          value={form.is_unlisted}
          onChange={set("is_unlisted")}
        />
      </Card>
      <Text variant="caption" color={colors.muted}>
        * Required. Your address and household are edited from Household.
      </Text>
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <Button label="Save profile" busy={busy} onPress={save} />
    </>
  );
}

export default function EditProfile() {
  const { state, reload } = useOwnProfile("/profile/edit");
  return (
    <>
      <Stack.Screen options={{ title: "Edit profile", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading your profile" /> : null}
        {state.status === "failed" ? <Failed what="your profile" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && state.data ? <Form profile={state.data.profile} email={state.data.email} /> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
