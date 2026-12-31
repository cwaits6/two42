import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { signOutHere } from "@/auth/signOutHere";
import { ReadError } from "@/data/backend";
import { photoLinks } from "@/data/photoLinks";
import { logError } from "@/log";
import { pickSquareJpeg } from "@/screens/pickPhoto";
import { useSetup } from "@/screens/setup/SetupContext";
import { DateFields, Failure, LockedValue, StepIntro } from "@/screens/setup/parts";
import { aboutYouErrors, type SetupErrors, type SetupFields } from "@/screens/setupForm";
import { backend } from "@/services";
import { initials } from "@/shared/names";
import { titleCaseName } from "@/shared/sanitize";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

const ROUTE = "/setup";
const UPLOAD_FAILED = "Couldn't upload the photo. Try again.";

type NameField = "first_name" | "last_name" | "preferred_name";

export default function AboutYou() {
  const colors = useColors();
  const { viewer, fields, change, locks, photo, setPhoto } = useSetup();
  const router = useRouter();
  const [errors, setErrors] = useState<SetupErrors>({});
  const [uploading, setUploading] = useState(false);
  const [photoFailure, setPhotoFailure] = useState<string | null>(null);

  const edit = (changed: Partial<SetupFields>) => {
    change(changed);
    setErrors((shown) => Object.fromEntries(Object.entries(shown).filter(([field]) => !(field in changed))));
  };

  const name = (field: NameField, label: string, extra: object = {}) => (
    <Field
      label={label}
      value={fields[field]}
      onChangeText={(value) => edit({ [field]: value })}
      onBlur={() => change({ [field]: titleCaseName(fields[field]) ?? "" })}
      error={errors[field]}
      testID={`setup-${field}`}
      {...extra}
    />
  );

  async function choosePhoto() {
    setUploading(true);
    setPhotoFailure(null);
    try {
      const jpeg = await pickSquareJpeg();
      if (!jpeg) return;
      const result = await backend.uploadOwnPhoto(viewer, jpeg);
      if (!result.ok) setPhotoFailure(result.message);
      if (!result.ok && !result.changed) return;
      // The new photo is stored under the same value, so its old link must not be reused.
      if (photo) photoLinks.forget(photo);
      const own = await backend.ownProfile(viewer);
      if (own) setPhoto(own.profile.avatar_url);
    } catch (error) {
      if (!(error instanceof ReadError)) logError("Photo choice failed", error, { route: ROUTE, step: "pick_photo" });
      setPhotoFailure(UPLOAD_FAILED);
    } finally {
      setUploading(false);
    }
  }

  function next() {
    const found = aboutYouErrors(fields);
    setErrors(found);
    if (Object.keys(found).length === 0) router.push("/setup/gender" as Href);
  }

  return (
    <Screen>
      <Text variant="body">
        Add what you want to share and who you live with, so people in your groups can find you.
      </Text>
      <StepIntro step="About you" intro="Your name and photo, as the directory shows them." />
      <Card>
        <AdaptiveRow style={styles.photo}>
          <Avatar initials={initials(fields) || "?"} size={80} photo={photo} />
          <View style={styles.photoText}>
            <Button
              kind="secondary"
              label={uploading ? "Uploading…" : photo ? "Change photo" : "Add photo"}
              busy={uploading}
              onPress={choosePhoto}
            />
            <Text variant="callout" color={colors.muted}>
              A photo is optional.
            </Text>
          </View>
        </AdaptiveRow>
        <Failure message={photoFailure} />
      </Card>
      <Card>
        {locks.name ? (
          <>
            <LockedValue label="First name" value={fields.first_name} />
            <LockedValue label="Last name" value={fields.last_name} />
          </>
        ) : (
          <>
            {name("first_name", "First name *", { autoComplete: "given-name" })}
            {name("last_name", "Last name *", { autoComplete: "family-name" })}
          </>
        )}
        {name("preferred_name", "Preferred name", {
          hint: "The name people call you, if it isn’t your first name.",
        })}
      </Card>
      <Card>
        <Text variant="heading">Birthday</Text>
        <DateFields
          prefix="birth"
          value={{ month: fields.birth_month, day: fields.birth_day, year: fields.birth_year }}
          onChange={(date) => edit({ birth_month: date.month, birth_day: date.day, birth_year: date.year })}
          errors={errors}
        />
        <Text variant="caption" color={colors.muted}>
          The year is optional.
        </Text>
      </Card>
      {locks.name ? null : (
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      )}
      <Button label="Continue" onPress={next} testID="setup-continue" />
      <Button kind="plain" label="Sign out" onPress={() => void signOutHere()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { gap: space.lg },
  photoText: { ...adaptiveText, gap: space.sm, alignItems: "flex-start" },
});
