import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { BACKUP_COPY as COPY } from "@/screens/messages/backup/copy";
import { messagesLock, restoreAsked } from "@/screens/messages/lock/lockState";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/** On Home while two42 has a backup of the person's messages that this phone hasn't restored, until Not now. */
export function RestoreMessagesCard() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const lock = useStore(messagesLock);
  // Asked once the prompt at sign-in is answered: locked messages need no restore.
  const open = lock?.viewerId === viewer.userId && lock.state === "open";
  const [offered, setOffered] = useState<string | null>(null);
  // A check that started before Not now must not bring the card back.
  const dismissals = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!open) return;
      let live = true;
      const at = dismissals.current;
      backend.offerRestoreOnHome(viewer).then(
        (offer) => live && at === dismissals.current && setOffered(offer ? viewer.userId : null),
        () => live && setOffered(null),
      );
      return () => {
        live = false;
      };
    }, [viewer, open]),
  );
  if (!open || offered !== viewer.userId) return null;
  return (
    <Card style={styles.card} testID="home-restore-messages">
      <Text variant="body">{COPY.storedHere}</Text>
      <View style={styles.actions}>
        <Button
          label={COPY.restoreMine}
          testID="home-restore-messages-start"
          onPress={() => {
            restoreAsked.set(viewer.userId);
            router.navigate(`/g/${group.groupId}/messages` as Href);
          }}
        />
        <Button
          kind="plain"
          label={COPY.notNow}
          testID="home-restore-messages-not-now"
          onPress={() => {
            dismissals.current += 1;
            setOffered(null);
            void backend.dismissRestoreOnHome(viewer).catch(() => undefined);
          }}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  actions: { gap: space.sm },
});
