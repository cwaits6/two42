import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { photoLinks } from "@/data/photoLinks";
import type { Gender, OwnHousehold, OwnProfile } from "@/data/types";
import { logError } from "@/log";
import { useMember, useViewer } from "@/member/MemberContext";
import { pickSquareJpeg } from "@/screens/pickPhoto";
import {
  householdHasAddress,
  profileForm,
  profileLocks,
  profileUpdate,
  type ProfileForm,
  type ProfileFormErrors,
} from "@/screens/profileForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { initials } from "@/shared/names";
import type { ProfileRecords } from "@/shared/recordsTypes";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const GENDERS: { value: Gender; label: string }[] = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];

/** Two large choices; pressing the chosen one again clears it. */
function GenderChoice({ value, onChange }: { value: Gender | null; onChange: (value: Gender | null) => void }) {
  return (
    <AdaptiveRow style={styles.choices}>
      {GENDERS.map((option) => {
        const chosen = value === option.value;
        return (
          <Button
            key={option.value}
            label={option.label}
            kind={chosen ? "primary" : "secondary"}
            accessibilityState={{ selected: chosen }}
            onPress={() => onChange(chosen ? null : option.value)}
            style={styles.choice}
          />
        );
      })}
    </AdaptiveRow>
  );
}

/** A detail the church's records lock, shown as text: there is nothing to edit. */
function LockedValue({ label, value }: { label?: string; value: string }) {
  return (
    <View style={styles.locked}>
      {label ? <Text variant="callout">{label}</Text> : null}
      <Text variant="body">{value || "Not given"}</Text>
      <Text variant="caption" color={colors.muted}>
        Managed by your church
      </Text>
    </View>
  );
}

const genderLabel = (gender: Gender | null) => GENDERS.find((option) => option.value === gender)?.label ?? "";

const UPLOAD_FAILED = "Couldn't upload the photo. Try again.";

/** Change and remove save at once and reload, as they do on the web. */
function PhotoCard({ profile, onChanged }: { profile: OwnProfile; onChanged: () => void }) {
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(
    action: "upload" | "remove",
    write: () => Promise<WriteResult | null>,
  ) {
    setBusy(action);
    setFailure(null);
    const result = await write();
    setBusy(null);
    if (!result) return;
    if (!result.ok) setFailure(result.message);
    if (!result.ok && !result.changed) return;
    // The new photo is stored under the same value, so its old link must not be reused.
    if (profile.avatar_url) photoLinks.forget(profile.avatar_url);
    onChanged();
    // The photo in every tab's header comes from the member read once per sign-in.
    reloadMember();
  }

  const change = () =>
    run("upload", async () => {
      try {
        const jpeg = await pickSquareJpeg();
        return jpeg ? await backend.uploadOwnPhoto(viewer, jpeg) : null;
      } catch (error) {
        logError("Photo choice failed", error, { route: "/profile/edit", step: "pick_photo" });
        return { ok: false, message: UPLOAD_FAILED };
      }
    });

  const remove = () =>
    Alert.alert("Remove your photo?", "Initials show in its place.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove photo", style: "destructive", onPress: () => void run("remove", () => backend.removeOwnPhoto(viewer)) },
    ]);

  return (
    <Card style={styles.photo}>
      <Avatar initials={initials(profile)} size={96} photo={profile.avatar_url} />
      <Button
        kind="secondary"
        label={busy === "upload" ? "Uploading…" : "Change photo"}
        busy={busy === "upload"}
        disabled={!!busy}
        onPress={change}
      />
      {profile.avatar_url ? (
        <Button
          kind="danger"
          label={busy === "remove" ? "Removing…" : "Remove photo"}
          busy={busy === "remove"}
          disabled={!!busy}
          onPress={remove}
        />
      ) : null}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
    </Card>
  );
}

function Form({
  profile,
  email,
  household,
  records,
  onPhotoChanged,
}: {
  profile: OwnProfile;
  email: string | null;
  household: OwnHousehold | null;
  records: ProfileRecords | null;
  onPhotoChanged: () => void;
}) {
  const viewer = useViewer();
  const router = useRouter();
  const { reload } = useMember();
  // The draft is compared with the values it started from: a photo change reloads the profile, and
  // comparing with the reloaded values would write back fields changed elsewhere that were not edited here.
  const [base] = useState(() => ({ profile, household }));
  const [form, setForm] = useState<ProfileForm>(() => profileForm(base.profile, base.household));
  const [errors, setErrors] = useState<ProfileFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set =
    <K extends keyof ProfileForm>(field: K) =>
    (value: ProfileForm[K]) =>
      setForm({ ...form, [field]: value });
  const ownAddress = !householdHasAddress(base.household) || form.different_address;
  const locks = profileLocks(records);

  async function save() {
    const result = profileUpdate(form, base.profile, base.household, locks);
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
    if (saved.ok) {
      // Home's greeting and the name on a new comment come from the member read once per sign-in.
      reload();
      router.back();
    } else setFailure(saved.message);
  }

  const field = (key: keyof ProfileForm, label: string, extra: object = {}) => (
    <Field label={label} value={form[key] as string} onChangeText={set(key)} error={errors[key]} {...extra} />
  );

  return (
    <>
      <PhotoCard profile={profile} onChanged={onPhotoChanged} />
      <Text variant="callout" color={colors.muted}>
        Everything you add here shows in the directory, except a birth year, which can only go into a phone contact
        someone saves. Title and gender aren’t shown there. Leave out anything you don’t want shown.
      </Text>
      <Card>
        <Text variant="heading">Name</Text>
        {locks.name ? (
          <>
            <LockedValue label="First name" value={form.first_name} />
            <LockedValue label="Last name" value={form.last_name} />
          </>
        ) : (
          <>
            {field("first_name", "First name *", { autoComplete: "given-name" })}
            {field("last_name", "Last name", { autoComplete: "family-name" })}
          </>
        )}
        {field("preferred_name", "Preferred name")}
        {locks.title ? (
          <LockedValue label="Title" value={form.title} />
        ) : (
          field("title", "Title", { placeholder: "e.g. Dr., Pastor", autoCapitalize: "none" })
        )}
        {locks.suffix ? (
          <LockedValue label="Suffix" value={form.suffix} />
        ) : (
          field("suffix", "Suffix", { placeholder: "e.g. Jr., III", autoCapitalize: "none" })
        )}
        <Text variant="caption" color={colors.muted}>
          A suffix shows after the name everywhere. A title shows only on this profile and a group’s Leadership list.
        </Text>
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
        <Text variant="caption" color={colors.muted}>
          The year is optional.
        </Text>
      </Card>
      <Card>
        <Text variant="heading">Gender</Text>
        {locks.gender ? (
          <LockedValue value={genderLabel(form.gender)} />
        ) : (
          <GenderChoice value={form.gender} onChange={set("gender")} />
        )}
        <Text variant="caption" color={colors.muted}>
          Lets people filter the directory by Male or Female. It isn’t shown on the entry.
        </Text>
      </Card>
      <Card>
        <Text variant="heading">Address</Text>
        {householdHasAddress(base.household) ? (
          <SwitchRow
            label="My address is different from my household’s"
            value={form.different_address}
            onChange={set("different_address")}
          />
        ) : null}
        {ownAddress ? (
          <>
            {field("address_line1", "Street address", { autoComplete: "street-address", placeholder: "123 Main St" })}
            {field("address_line2", "Apt / unit", { placeholder: "Apt 4B" })}
            {field("city", "City")}
            {field("state", "State", { autoCapitalize: "characters", maxLength: 2, placeholder: "TX" })}
            {field("postal_code", "ZIP", { keyboardType: "number-pad", placeholder: "12345" })}
          </>
        ) : null}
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
        <SwitchRow label="Hide me from the directory" value={form.is_unlisted} onChange={set("is_unlisted")} />
      </Card>
      {locks.name ? null : (
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      )}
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
  const { state, reload, refresh } = useOwnProfile("/profile/edit", { records: true });
  return (
    <>
      <Stack.Screen options={{ title: "Edit profile" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading your profile" /> : null}
        {state.status === "failed" ? <Failed what="your profile" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && state.data ? (
          <Form
            profile={state.data.profile}
            email={state.data.email}
            household={state.data.household}
            records={state.data.records}
            onPhotoChanged={refresh}
          />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
  locked: { gap: space.xs },
  photo: { alignItems: "center", gap: space.md },
  choices: { gap: space.sm },
  choice: { flexGrow: 1 },
});
