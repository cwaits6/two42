import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";

import type { MessagesNotices as Notices } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { LOCK_COPY as COPY, NOTICE_LINE } from "./copy";

const NONE: Notices = { notice: null, warning: "none" };

/**
 * What Messages has to tell the person about this phone, read each time it comes into view. A notice stays
 * for that one visit. The warning is read again when the app comes back, since a passcode is set in
 * the phone's own Settings.
 */
export function useMessagesNotices(viewer: Viewer): { notices: Notices; dismiss: () => void } {
  const [shown, setShown] = useState<{ user: string; notices: Notices }>({ user: viewer.userId, notices: NONE });
  // A read that started before Dismiss must not bring the warning back.
  const dismissals = useRef(0);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const read = (visit: boolean) => {
        const at = dismissals.current;
        return backend.messagesNotices(viewer).then(
          (next) => {
            if (!live) return;
            setShown((last) => ({
              user: viewer.userId,
              notices: {
                notice: next.notice ?? (visit || last.user !== viewer.userId ? null : last.notices.notice),
                warning: at === dismissals.current ? next.warning : "none",
              },
            }));
            if (next.notice) void backend.noticeShown(viewer).catch(() => undefined);
          },
          () => undefined,
        );
      };
      void read(true);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void read(false);
      });
      return () => {
        live = false;
        subscription.remove();
      };
    }, [viewer]),
  );
  const dismiss = useCallback(() => {
    const hide = () => {
      dismissals.current += 1;
      setShown((last) => ({ ...last, notices: { ...last.notices, warning: "none" } }));
    };
    hide();
    // Again once it is saved, for a read that started in between.
    void backend.dismissPasscodeWarning(viewer).then(hide, () => undefined);
  }, [viewer]);
  return { notices: shown.user === viewer.userId ? shown.notices : NONE, dismiss };
}

/** Told once: why older messages are no longer on this phone. */
export function MessagesNotice({ notice }: { notice: Notices["notice"] }) {
  if (!notice) return null;
  return (
    <View style={styles.box} accessibilityRole="alert" testID={`messages-notice-${notice}`}>
      <Text variant="callout">{NOTICE_LINE[notice]}</Text>
    </View>
  );
}

/** The early warning on a phone with no passcode. */
export function PasscodeWarning({ warning, onDismiss }: { warning: Notices["warning"]; onDismiss: () => void }) {
  if (warning === "none") return null;
  return (
    <View style={styles.box} testID="messages-passcode-warning">
      <Text variant="callout">{warning === "backupOff" ? COPY.noPasscodeNoBackup : COPY.noPasscode}</Text>
      <Button kind="plain" label={COPY.dismiss} onPress={onDismiss} style={styles.dismiss} testID="messages-passcode-dismiss" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: space.xs,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.marigold,
    backgroundColor: colors.panel,
  },
  dismiss: { alignSelf: "flex-end" },
});
