import * as MediaLibrary from "expo-media-library";
import { Image } from "expo-image";
import { useState } from "react";
import { Alert, Linking, Modal, ScrollView, Share, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { logError } from "@/log";
import { MESSAGES_ROUTE } from "@/data/messages/server";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";

/** Saves the photo with add-only access, so two42 can't read the library. */
export async function saveToPhotos(uri: string): Promise<"saved" | "denied" | "failed"> {
  try {
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) return "denied";
    await MediaLibrary.Asset.create(uri);
    return "saved";
  } catch (error) {
    logError("Photo not saved to the library", error, { route: MESSAGES_ROUTE, step: "save_photo" });
    return "failed";
  }
}

/** A message photo at full size: pinch to zoom, Save to Photos and Share. `uri` is null while closed. */
export function PhotoViewer({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!uri) return;
    setSaving(true);
    const result = await saveToPhotos(uri);
    setSaving(false);
    if (result === "saved") Alert.alert("Saved", "The photo is in your library.");
    else if (result === "denied") {
      Alert.alert("Allow two42 to add photos", "Turn on Photos for two42 in Settings, then try again.", [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings() },
      ]);
    } else Alert.alert("Photo not saved", "Try again.");
  }

  async function share() {
    if (!uri) return;
    await Share.share({ url: uri }).catch((error: unknown) => {
      logError("Photo not shared", error, { route: MESSAGES_ROUTE, step: "share_photo" });
    });
  }

  return (
    <Modal visible={!!uri} animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <View style={[styles.page, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, space.md) }]} testID="photo-viewer">
        <View style={styles.top}>
          <Button kind="plain" label="Close" onPress={onClose} style={styles.close} testID="photo-viewer-close" />
        </View>
        <ScrollView
          style={styles.zoom}
          contentContainerStyle={styles.zoomContent}
          maximumZoomScale={4}
          minimumZoomScale={1}
          centerContent
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
        >
          {uri ? (
            <Image
              source={{ uri }}
              contentFit="contain"
              style={styles.image}
              accessible
              accessibilityRole="image"
              accessibilityLabel="Photo"
              testID="photo-viewer-image"
            />
          ) : null}
        </ScrollView>
        <View style={styles.actions}>
          <Button kind="secondary" label="Save to Photos" busy={saving} onPress={() => void save()} style={styles.action} testID="photo-save" />
          <Button kind="secondary" label="Share" onPress={() => void share()} style={styles.action} testID="photo-share" />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.espresso },
  top: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.md },
  close: { backgroundColor: colors.card },
  zoom: { flex: 1 },
  zoomContent: { flexGrow: 1 },
  image: { flex: 1, width: "100%" },
  actions: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md },
  action: { flex: 1, backgroundColor: colors.card },
});
