import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { Viewer } from "@/data/types";
import { needsSetup } from "@/member/needsSetup";
import { Failure } from "@/screens/messages/backup/Page";
import { unlockFirst } from "@/screens/messages/lock/useMessagesLock";
import { backend, session } from "@/services";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { PASSKEY_COPY as COPY } from "./passkeyCopy";
import { PasskeyClosed } from "./PasskeyClosed";
import { refusal } from "./refusal";

/**
 * The person's one offer of a passkey, in front of everything else after they
 * signed in with a password. Used up as it shows; `children` open at once when
 * it isn't theirs to see.
 */
export function PasskeyOffer({ viewer, children }: { viewer: Viewer | null; children: ReactNode }) {
  const colors = useColors();
  const [at, setAt] = useState<"checking" | "offer" | "closed" | "done">(() => (session.takePasswordSignIn() ? "checking" : "done"));
  const asked = useRef(false);

  useEffect(() => {
    if (at !== "checking" || asked.current) return;
    asked.current = true;
    void (async () => {
      const { on, can } = await backend.passkeys.ready();
      // Before the offer, so a passkey added from it can open the backup kept here too. Those the member area
      // doesn't ask yet aren't asked here either.
      if (on && can && viewer && viewer.role !== "pending" && !needsSetup(viewer)) await unlockFirst(viewer);
      // Asked first, so a phone that can't make one doesn't use the offer up.
      setAt(on && can && (await backend.passkeys.claimOffer(viewer)) ? "offer" : "done");
    })();
  }, [at, viewer]);

  if (at === "done") return children;
  if (at === "closed" && viewer) {
    return (
      <SafeAreaView style={[styles.page, { backgroundColor: colors.paper }]}>
        <PasskeyClosed viewer={viewer} onDone={() => setAt("done")} />
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.paper }]}>
      <ScrollView contentContainerStyle={styles.content}>
        {at === "offer" ? (
          <Offer viewer={viewer} onDone={(opensBackup) => setAt(opensBackup === false ? "closed" : "done")} />
        ) : (
          <Loading label="Signing you in" />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Offer({ viewer, onDone }: { viewer: Viewer | null; onDone: (opensBackup: boolean | null) => void }) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setFailure(null);
    const added = await backend.passkeys.add(viewer);
    setBusy(false);
    if (added.ok) onDone(added.opensBackup);
    else setFailure(refusal(added.why));
  }

  return (
    <View style={styles.offer} testID="passkey-offer">
      <Text variant="largeTitle" accessibilityRole="header">
        {COPY.offer}
      </Text>
      <Text variant="body" color={colors.subtle}>
        {COPY.about}
      </Text>
      <Failure message={failure} />
      <View style={styles.actions}>
        <Button label={COPY.add} busy={busy} onPress={add} testID="passkey-offer-add" />
        <Button kind="plain" label={COPY.notNow} disabled={busy} onPress={() => onDone(null)} testID="passkey-offer-not-now" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: space.xl },
  offer: { gap: space.lg, width: "100%", maxWidth: 440, alignSelf: "center" },
  actions: { gap: space.sm },
});
