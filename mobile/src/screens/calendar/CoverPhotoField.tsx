import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { usePhotoLink } from "@/data/photoLinks";
import { logError } from "@/log";
import { pickPhoto, type CroppedPhoto, type PickedPhoto } from "@/screens/pickPhoto";
import {
  ADD_COVER,
  CHANGE_COVER,
  COVER_DESCRIPTION_HELP,
  COVER_DESCRIPTION_LABEL,
  COVER_DESCRIPTION_LIMIT,
  COVER_UPLOAD_FAILED,
  REMOVE_COVER,
  SHAPE_RATIO,
  type Cover,
  type CoverDraft,
} from "@/shared/coverPhoto";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { showDialog } from "@/ui/dialog";
import { Field } from "@/ui/Field";

import { CoverPhotoCrop } from "./CoverPhotoCrop";
import { curly } from "./curly";

/** The cover photo on the event form. Nothing is stored until the form is saved. */
export function CoverPhotoField({
  value,
  onChange,
  stored,
  disabled,
  onPicking,
}: {
  value: CoverDraft<CroppedPhoto>;
  onChange: (next: CoverDraft<CroppedPhoto>) => void;
  /** The photo the event has. */
  stored: Cover | null;
  disabled: boolean;
  /** True while a picked photo is being read, before the crop step shows it. */
  onPicking: (picking: boolean) => void;
}) {
  const styles = useStyles();
  const [picking, setPicking] = useState(false);
  const [cropping, setCropping] = useState<PickedPhoto | null>(null);
  const picked = typeof value.photo === "object" ? value.photo : null;
  const link = usePhotoLink(value.photo === "stored" ? stored?.url : null);
  const has = value.photo !== "none";
  const uri = picked?.picked.uri ?? link;
  const words = value.description.trim();
  const shape = picked?.shape ?? stored?.shape ?? "wide";

  async function pick() {
    setPicking(true);
    onPicking(true);
    try {
      const photo = await pickPhoto();
      if (photo) setCropping(photo);
    } catch (error) {
      logError("Cover photo could not be read", error, { route: "/g/[groupId]/calendar/[id]/edit", step: "pick_photo" });
      showDialog(curly(COVER_UPLOAD_FAILED));
    } finally {
      setPicking(false);
      onPicking(false);
    }
  }

  return (
    <View style={styles.field}>
      {has && uri ? (
        <Image
          source={{ uri }}
          contentFit="cover"
          accessible={!!words}
          accessibilityElementsHidden={!words}
          importantForAccessibility={words ? "yes" : "no-hide-descendants"}
          accessibilityRole="image"
          accessibilityLabel={words || undefined}
          style={[styles.preview, { aspectRatio: SHAPE_RATIO[shape] }, shape === "wide" ? styles.wide : styles.card]}
          testID={`cover-preview-${shape}`}
        />
      ) : null}
      <Button kind="secondary" label={has ? CHANGE_COVER : ADD_COVER} busy={picking} disabled={disabled} onPress={() => void pick()} testID="cover-pick" />
      {has ? (
        <>
          <Button
            kind="secondary"
            label={REMOVE_COVER}
            disabled={disabled || picking}
            onPress={() => onChange({ photo: "none", description: "" })}
            testID="cover-remove"
          />
          <Field
            label={COVER_DESCRIPTION_LABEL}
            hint={COVER_DESCRIPTION_HELP}
            value={value.description}
            onChangeText={(description) => onChange({ ...value, description })}
            maxLength={COVER_DESCRIPTION_LIMIT}
            editable={!disabled}
            multiline
            style={styles.description}
            testID="cover-description"
          />
        </>
      ) : null}
      {cropping ? (
        <CoverPhotoCrop
          photo={cropping}
          onSave={(cropped, chosen) => {
            onChange({ ...value, photo: { picked: cropped, shape: chosen } });
            setCropping(null);
          }}
          onClose={() => setCropping(null)}
        />
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    field: { gap: space.md, paddingVertical: space.xs },
    preview: { borderRadius: radius.sm, backgroundColor: colors.panel },
    wide: { width: "100%", maxWidth: 384 },
    card: { width: 176 },
    description: { minHeight: 76 },
  }),
);
