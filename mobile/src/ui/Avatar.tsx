import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { usePhotoLink } from "@/data/photoLinks";
import { MIN_TARGET, radius, type Color } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { PhotoViewer } from "./PhotoViewer";
import { Text } from "./Text";

/**
 * Initials in a circle, with the person's photo over them once it loads.
 * `photo` is the stored value from the person's row; initials stay while it
 * loads and whenever it can't be shown. In a header toolbar view, pass the
 * colors from `useHeaderColors()`.
 *
 * With `viewName`, a photo that can be shown is a button that opens it full
 * screen; initials alone never are. Leave it out where the avatar sits inside
 * a row that is already one control.
 */
export function Avatar({
  initials,
  size = 44,
  color,
  textColor,
  photo,
  viewName,
}: {
  initials: string;
  size?: number;
  color?: Color;
  textColor?: Color;
  photo?: string | null;
  viewName?: string;
}) {
  const colors = useColors();
  const link = usePhotoLink(photo);
  const [failed, setFailed] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const round = { width: size, height: size, borderRadius: size / 2 };
  const circle = (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, round, { backgroundColor: color ?? colors.clayTint }]}
    >
      <Text variant="label" color={textColor ?? colors.clayDeep} maxFontSizeMultiplier={1.2}>
        {initials}
      </Text>
      {link && failed !== link ? (
        <Image
          testID="avatar-photo"
          source={{ uri: link }}
          recyclingKey={photo}
          contentFit="cover"
          accessible={false}
          onError={() => setFailed(link)}
          style={[StyleSheet.absoluteFill, round]}
        />
      ) : null}
    </View>
  );
  if (!viewName || !photo || !link || failed === link) {
    // Ends the viewing, or the photo's return would open the viewer with no press.
    if (viewing) setViewing(false);
    return circle;
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View photo of ${viewName}`}
        hitSlop={Math.max(0, (MIN_TARGET - size) / 2)}
        onPress={() => setViewing(true)}
        testID="avatar-view"
        style={({ pressed }) => pressed && styles.pressed}
      >
        {circle}
      </Pressable>
      <PhotoViewer
        photos={[{ stored: photo, label: `Photo of ${viewName}` }]}
        visible={viewing}
        onClose={() => setViewing(false)}
      />
    </>
  );
}

/**
 * A household's photo across the screen's width, from the stored value on its
 * row. Takes no space until it has loaded, nor when there is none or it can't
 * be shown, as the web shows nothing in its place. Once loaded it is a button
 * that opens the photo full screen.
 */
export function HouseholdPhoto({ photo, familyName }: { photo: string | null | undefined; familyName: string }) {
  const link = usePhotoLink(photo);
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  if (!photo || !link || failed === link) {
    // Ends the viewing, or the photo's return would open the viewer with no press.
    if (viewing) setViewing(false);
    return null;
  }
  const shown = loaded === link;
  const name = `${familyName} household`;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View photo of ${name}`}
        accessibilityElementsHidden={!shown}
        importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
        disabled={!shown}
        onPress={() => setViewing(true)}
        testID="household-photo-view"
        style={({ pressed }) => [!shown && styles.loading, pressed && styles.pressed]}
      >
        <Image
          testID="household-photo"
          source={{ uri: link }}
          recyclingKey={photo}
          contentFit="cover"
          accessible={false}
          onLoad={() => setLoaded(link)}
          onError={() => setFailed(link)}
          style={styles.household}
        />
      </Pressable>
      <PhotoViewer photos={[{ stored: photo, label: `Photo of ${name}` }]} visible={viewing} onClose={() => setViewing(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  household: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.md },
  // Out of layout until it loads, so a slow photo leaves no blank gap.
  loading: { position: "absolute", opacity: 0, pointerEvents: "none" },
  pressed: { opacity: 0.8 },
});
