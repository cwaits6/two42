import { Column, Host, ModalBottomSheet, type ModalBottomSheetRef } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, padding, verticalScroll } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode, Ref } from "react";
import { StyleSheet } from "react-native";

import { space } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { composeColors } from "./material";

/**
 * A Material bottom sheet in the app's colors and mode, open to its content's
 * height. It is shown while it is mounted. Back, a tap outside it and a swipe
 * down each call `onDismiss` once it has closed; to close it from code, await
 * `ref.hide()` and then unmount it. Its children are Compose views, and scroll
 * when they are taller than the screen.
 */
export function MaterialSheet({
  ref,
  onDismiss,
  children,
}: {
  ref?: Ref<ModalBottomSheetRef>;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const { scheme, values } = useScheme();
  return (
    <Host colorScheme={scheme} colorOverrides={composeColors(values)} style={styles.host}>
      <ModalBottomSheet
        ref={ref}
        onDismissRequest={onDismiss}
        skipPartiallyExpanded
        containerColor={values.card}
        contentColor={values.espresso}
      >
        <Column modifiers={[fillMaxWidth(), verticalScroll(), padding(0, 0, 0, space.sm)]}>{children}</Column>
      </ModalBottomSheet>
    </Host>
  );
}

// The sheet has its own window, so the view that holds it takes no room on the page.
const styles = StyleSheet.create({ host: { position: "absolute" } });
