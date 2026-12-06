import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { usePhotoLink } from "@/data/photoLinks";
import { colors, radius, type Color } from "@/theme/tokens";

import { Text } from "./Text";

/**
 * Initials in a circle, with the person's photo over them once it loads.
 * `photo` is the stored value from the person's row; initials stay while it
 * loads and whenever it can't be shown. In a header toolbar view, pass the
 * colors from `useHeaderColors()`.
 */
export function Avatar({
  initials,
  size = 44,
  color = colors.clayTint,
  textColor = colors.clayDeep,
  photo,
}: {
  initials: string;
  size?: number;
  color?: Color;
  textColor?: Color;
  photo?: string | null;
}) {
  const link = usePhotoLink(photo);
  const [failed, setFailed] = useState<string | null>(null);
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, round, { backgroundColor: color }]}
    >
      <Text variant="label" color={textColor} maxFontSizeMultiplier={1.2}>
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
}

/**
 * A household's photo across the screen's width, from the stored value on its
 * row. Takes no space until it has loaded, nor when there is none or it can't
 * be shown, as the web shows nothing in its place.
 */
export function HouseholdPhoto({ photo, familyName }: { photo: string | null | undefined; familyName: string }) {
  const link = usePhotoLink(photo);
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  if (!link || failed === link) return null;
  const shown = loaded === link;
  return (
    <Image
      testID="household-photo"
      source={{ uri: link }}
      recyclingKey={photo}
      contentFit="cover"
      accessibilityLabel={`${familyName} household photo`}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      onLoad={() => setLoaded(link)}
      onError={() => setFailed(link)}
      style={[styles.household, !shown && styles.loading]}
    />
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  household: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.md },
  // Out of layout until it loads, so a slow photo leaves no blank gap.
  loading: { position: "absolute", opacity: 0, pointerEvents: "none" },
});
